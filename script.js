class ChatApplication {
    constructor() {
        this.socket = null;
        this.currentUser = null;
        this.currentRoom = 'random';
        this.currentRoomType = 'public';
        this.isRoomOwner = false;
        this.rooms = new Map();
        this.users = new Map();
        this.typingUsers = new Set();
        this.typingTimeout = null;
        
        this.initializeEventListeners();
        this.initDarkMode();
        this.connectWebSocket();
        this.loadFromLocalStorage();
    }

    initDarkMode() {
        // Check for saved theme preference
        const savedTheme = localStorage.getItem('chatTheme');
        const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        
        if (savedTheme === 'dark' || (!savedTheme && prefersDark)) {
            document.body.classList.add('dark-theme');
            this.updateThemeToggleButton(true);
        }
        
        // Theme toggle button
        document.getElementById('themeToggle').addEventListener('click', () => {
            const isDark = document.body.classList.toggle('dark-theme');
            localStorage.setItem('chatTheme', isDark ? 'dark' : 'light');
            this.updateThemeToggleButton(isDark);
        });
    }
    
    updateThemeToggleButton(isDark) {
        const btn = document.getElementById('themeToggle');
        btn.innerHTML = isDark ? 
            '<i class="fas fa-sun"></i>' : 
            '<i class="fas fa-moon"></i>';
        btn.title = isDark ? 'Switch to light mode' : 'Switch to dark mode';
    }

    initializeEventListeners() {
        // Room action selection handler
        document.getElementById('roomAction').addEventListener('change', (e) => {
            this.handleRoomActionSelection(e.target.value);
        });
        
        // Switch between join/create links
        document.getElementById('switchToJoin').addEventListener('click', (e) => {
            e.preventDefault();
            document.getElementById('roomAction').value = 'join_private';
            this.handleRoomActionSelection('join_private');
            document.getElementById('joinPrivateRoomName').focus();
        });
        
        document.getElementById('switchToCreate').addEventListener('click', (e) => {
            e.preventDefault();
            document.getElementById('roomAction').value = 'create_private';
            this.handleRoomActionSelection('create_private');
            document.getElementById('createPrivateRoomName').focus();
        });
        
        // Authentication
        document.getElementById('joinChat').addEventListener('click', () => this.handleJoin());
        document.getElementById('username').addEventListener('keypress', (e) => {
            if (e.key === 'Enter') this.handleJoin();
        });
        
        // Chat functionality
        document.getElementById('sendMessageBtn').addEventListener('click', () => this.sendMessage());
        document.getElementById('messageInput').addEventListener('keypress', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                this.sendMessage();
            }
        });
        
        // Typing indicator
        document.getElementById('messageInput').addEventListener('input', () => this.handleTyping());
        
        // Room management in sidebar
        document.getElementById('createRoomBtn').addEventListener('click', () => this.createPrivateRoomInSidebar());
        document.getElementById('createRoomInput').addEventListener('keypress', (e) => {
            if (e.key === 'Enter') this.createPrivateRoomInSidebar();
        });
        document.getElementById('createRoomPassword').addEventListener('keypress', (e) => {
            if (e.key === 'Enter') this.createPrivateRoomInSidebar();
        });
        
        // Formatting tools
        document.querySelectorAll('.format-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.applyFormatting(e.currentTarget.dataset.format);
            });
        });
        
        // UI actions
        document.getElementById('logoutBtn').addEventListener('click', () => this.logout());
        document.getElementById('clearChatBtn').addEventListener('click', () => this.clearCurrentChat());
        document.getElementById('formattingHelpBtn').addEventListener('click', () => this.showFormattingHelp());
    }
    
    handleRoomActionSelection(action) {
        // Hide all room option groups first
        document.querySelectorAll('.room-option').forEach(group => {
            group.style.display = 'none';
        });
        
        // Clear all input fields
        this.clearRoomInputFields();
        
        // Clear error messages
        this.clearErrorMessages();
        
        // Show selected group
        switch(action) {
            case 'join_random':
                document.getElementById('randomRoomGroup').style.display = 'block';
                break;
            case 'join_private':
                document.getElementById('joinPrivateGroup').style.display = 'block';
                document.getElementById('joinPrivateRoomName').focus();
                break;
            case 'create_private':
                document.getElementById('createPrivateGroup').style.display = 'block';
                document.getElementById('createPrivateRoomName').focus();
                break;
        }
    }
    
    clearRoomInputFields() {
        document.getElementById('joinPrivateRoomName').value = '';
        document.getElementById('joinPrivateRoomPassword').value = '';
        document.getElementById('createPrivateRoomName').value = '';
        document.getElementById('createPrivateRoomPassword').value = '';
        document.getElementById('createPrivateRoomConfirm').value = '';
    }
    
    clearErrorMessages() {
        document.getElementById('usernameError').style.display = 'none';
        document.getElementById('joinPrivateError').style.display = 'none';
        document.getElementById('createPrivateError').style.display = 'none';
    }

    connectWebSocket() {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${protocol}//${window.location.host}`;
        
        console.log('Connecting to WebSocket:', wsUrl);
        this.socket = new WebSocket(wsUrl);
        
        this.socket.onopen = () => {
            this.updateConnectionStatus('connected', 'Connected');
            console.log('WebSocket connection established');
            
            // Send initial ping
            this.sendPing();
        };
        
        this.socket.onmessage = (event) => {
            try {
                const data = JSON.parse(event.data);
                this.handleSocketMessage(data);
            } catch (error) {
                console.error('Error parsing WebSocket message:', error);
            }
        };
        
        this.socket.onclose = (event) => {
            console.log('WebSocket closed:', event.code, event.reason);
            this.updateConnectionStatus('disconnected', 'Disconnected - Reconnecting...');
            
            // Show reconnection notification
            if (this.currentUser) {
                this.showNotification('Connection lost. Reconnecting...', 'error');
            }
            
            // Reconnect after delay
            setTimeout(() => {
                console.log('Attempting to reconnect...');
                this.connectWebSocket();
            }, 3000);
        };
        
        this.socket.onerror = (error) => {
            console.error('WebSocket error:', error);
            this.updateConnectionStatus('error', 'Connection error');
        };
        
        // Keep-alive ping
        this.keepAliveInterval = setInterval(() => {
            if (this.socket.readyState === WebSocket.OPEN) {
                this.sendPing();
            }
        }, 25000);
    }
    
    sendPing() {
        if (this.socket.readyState === WebSocket.OPEN) {
            this.socket.send(JSON.stringify({ type: 'ping' }));
        }
    }

    handleSocketMessage(data) {
        switch (data.type) {
            case 'welcome':
                this.handleWelcome(data);
                break;
            case 'room_created':
                this.handleRoomCreated(data);
                break;
            case 'user_joined':
                this.handleUserJoined(data);
                break;
            case 'user_left':
                this.handleUserLeft(data);
                break;
            case 'message':
                this.handleNewMessage(data);
                break;
            case 'room_list':
                this.updateRoomList(data.rooms);
                break;
            case 'typing':
                this.handleUserTyping(data);
                break;
            case 'pong':
                // Keep-alive response
                break;
            case 'error':
                this.showError(data.message);
                break;
        }
    }

    handleJoin() {
        const usernameInput = document.getElementById('username');
        const roomAction = document.getElementById('roomAction').value;
        
        const username = usernameInput.value.trim();
        
        let room = 'random';
        let password = '';
        let isPrivateRoom = false;
        let isOwner = false;
        
        // Validate username
        if (!username) {
            this.showError('Username is required', 'usernameError');
            return;
        }
        
        if (username.length < 3 || username.length > 20) {
            this.showError('Username must be 3-20 characters', 'usernameError');
            return;
        }
        
        if (!/^[a-zA-Z0-9_-\s]+$/.test(username)) {
            this.showError('Username can only contain letters, numbers, spaces, hyphens, and underscores', 'usernameError');
            return;
        }
        
        // Validate room action selection
        if (!roomAction) {
            this.showError('Please select an option', 'usernameError');
            return;
        }
        
        // Handle room action
        switch(roomAction) {
            case 'join_random':
                room = 'random';
                isPrivateRoom = false;
                isOwner = false;
                break;
                
            case 'join_private':
                const joinRoomName = document.getElementById('joinPrivateRoomName').value.trim();
                const joinPassword = document.getElementById('joinPrivateRoomPassword').value.trim();
                
                if (!joinRoomName) {
                    this.showError('Private room name is required', 'joinPrivateError');
                    return;
                }
                
                if (!/^[a-zA-Z0-9_-\s]+$/.test(joinRoomName)) {
                    this.showError('Room name can only contain letters, numbers, spaces, hyphens, and underscores', 'joinPrivateError');
                    return;
                }
                
                if (!joinPassword || joinPassword.length < 4) {
                    this.showError('Password must be at least 4 characters', 'joinPrivateError');
                    return;
                }
                
                room = joinRoomName.toLowerCase().replace(/\s+/g, '-');
                password = joinPassword;
                isPrivateRoom = true;
                isOwner = false;
                break;
                
            case 'create_private':
                const createRoomName = document.getElementById('createPrivateRoomName').value.trim();
                const createPassword = document.getElementById('createPrivateRoomPassword').value.trim();
                const confirmPassword = document.getElementById('createPrivateRoomConfirm').value.trim();
                
                if (!createRoomName) {
                    this.showError('Room name is required', 'createPrivateError');
                    return;
                }
                
                if (!/^[a-zA-Z0-9_-\s]+$/.test(createRoomName)) {
                    this.showError('Room name can only contain letters, numbers, spaces, hyphens, and underscores', 'createPrivateError');
                    return;
                }
                
                if (!createPassword || createPassword.length < 4) {
                    this.showError('Password must be at least 4 characters', 'createPrivateError');
                    return;
                }
                
                if (createPassword !== confirmPassword) {
                    this.showError('Passwords do not match', 'createPrivateError');
                    return;
                }
                
                room = createRoomName.toLowerCase().replace(/\s+/g, '-');
                password = createPassword;
                isPrivateRoom = true;
                isOwner = true;
                break;
        }
        
        this.currentUser = username;
        this.currentRoom = room;
        this.currentRoomType = isPrivateRoom ? 'private' : 'public';
        this.isRoomOwner = isOwner;
        
        // Store in localStorage
        localStorage.setItem('chatUsername', username);
        localStorage.setItem('lastRoom', room);
        
        // Hide auth modal, show chat
        document.getElementById('authModal').style.display = 'none';
        document.getElementById('chatContainer').style.display = 'flex';
        document.getElementById('currentUserDisplay').textContent = username;
        document.getElementById('currentRoom').textContent = room;
        
        // Update room type display
        this.updateRoomTypeDisplay();
        
        // Clear current chat
        this.clearChat();
        
        // Join room via WebSocket
        if (this.socket.readyState === WebSocket.OPEN) {
            this.socket.send(JSON.stringify({
                type: 'join',
                username: username,
                room: room,
                password: password,
                isPrivate: isPrivateRoom,
                isOwner: isOwner
            }));
        } else {
            this.showError('Cannot connect to server. Please try again.', 'usernameError');
            document.getElementById('authModal').style.display = 'flex';
            document.getElementById('chatContainer').style.display = 'none';
        }
    }

    createPrivateRoomInSidebar() {
        const roomInput = document.getElementById('createRoomInput');
        const passwordInput = document.getElementById('createRoomPassword');
        const roomName = roomInput.value.trim();
        const password = passwordInput.value.trim();
        
        if (!roomName) {
            this.showNotification('Please enter a room name', 'error');
            return;
        }
        
        if (!/^[a-zA-Z0-9_-\s]+$/.test(roomName)) {
            this.showNotification('Room name can only contain letters, numbers, spaces, hyphens, and underscores', 'error');
            return;
        }
        
        if (!password || password.length < 4) {
            this.showNotification('Password must be at least 4 characters', 'error');
            return;
        }
        
        const formattedRoomName = roomName.toLowerCase().replace(/\s+/g, '-');
        
        // Switch to create private room option in auth modal
        document.getElementById('authModal').style.display = 'flex';
        document.getElementById('chatContainer').style.display = 'none';
        
        // Set the username if already entered
        if (this.currentUser) {
            document.getElementById('username').value = this.currentUser;
        }
        
        // Set create private room option
        document.getElementById('roomAction').value = 'create_private';
        this.handleRoomActionSelection('create_private');
        
        // Pre-fill the room name and password
        document.getElementById('createPrivateRoomName').value = roomName;
        document.getElementById('createPrivateRoomPassword').value = password;
        document.getElementById('createPrivateRoomConfirm').value = password;
        
        // Clear sidebar inputs
        roomInput.value = '';
        passwordInput.value = '';
        
        this.showNotification(`Ready to create room "${roomName}". Fill username and click Continue.`, 'success');
    }

    updateRoomTypeDisplay() {
        const roomTypeElement = document.getElementById('roomType');
        roomTypeElement.textContent = this.currentRoomType === 'private' ? 'Private Room' : 'Public Room';
        roomTypeElement.className = `room-type ${this.currentRoomType}`;
        
        // Add owner badge if applicable
        if (this.isRoomOwner && this.currentRoomType === 'private') {
            roomTypeElement.innerHTML += ' <i class="fas fa-crown" style="margin-left: 4px; color: #fbbf24;"></i>';
        }
    }

    sendMessage() {
        const input = document.getElementById('messageInput');
        const message = input.value.trim();
        
        if (!message || !this.currentUser) return;
        
        if (this.socket.readyState === WebSocket.OPEN) {
            this.socket.send(JSON.stringify({
                type: 'message',
                username: this.currentUser,
                room: this.currentRoom,
                content: message,
                timestamp: new Date().toISOString()
            }));
            
            // Clear input and reset typing indicator
            input.value = '';
            this.stopTyping();
            
            // Play notification sound for sent message
            this.playNotificationSound();
        } else {
            this.showNotification('Cannot send message. Connection lost.', 'error');
        }
    }

    handleTyping() {
        if (!this.currentUser || !this.socket) return;
        
        if (this.typingTimeout) {
            clearTimeout(this.typingTimeout);
        }
        
        // Send typing notification
        if (this.socket.readyState === WebSocket.OPEN) {
            this.socket.send(JSON.stringify({
                type: 'typing',
                username: this.currentUser,
                room: this.currentRoom
            }));
        }
        
        // Clear typing status after 2 seconds
        this.typingTimeout = setTimeout(() => {
            this.stopTyping();
        }, 2000);
    }

    stopTyping() {
        if (this.socket && this.socket.readyState === WebSocket.OPEN) {
            this.socket.send(JSON.stringify({
                type: 'stop_typing',
                username: this.currentUser,
                room: this.currentRoom
            }));
        }
    }

    joinRoom(roomName) {
        if (!this.currentUser || roomName === this.currentRoom) return;
        
        // For private rooms, show auth modal for password entry
        if (roomName !== 'random') {
            this.showAuthModalForPrivateRoom(roomName);
            return;
        }
        
        const oldRoom = this.currentRoom;
        this.currentRoom = roomName;
        this.currentRoomType = 'public';
        this.isRoomOwner = false;
        
        // Update UI
        document.getElementById('currentRoom').textContent = roomName;
        this.updateRoomTypeDisplay();
        
        // Clear current chat
        this.clearChat();
        
        if (this.socket.readyState === WebSocket.OPEN) {
            this.socket.send(JSON.stringify({
                type: 'switch_room',
                username: this.currentUser,
                oldRoom: oldRoom,
                newRoom: roomName,
                password: ''
            }));
        }
        
        // Store last room
        localStorage.setItem('lastRoom', roomName);
    }
    
    showAuthModalForPrivateRoom(roomName) {
        // Show auth modal
        document.getElementById('authModal').style.display = 'flex';
        document.getElementById('chatContainer').style.display = 'none';
        
        // Set username from current user
        document.getElementById('username').value = this.currentUser;
        
        // Select join private room option
        document.getElementById('roomAction').value = 'join_private';
        this.handleRoomActionSelection('join_private');
        
        // Set room name and focus on password
        document.getElementById('joinPrivateRoomName').value = roomName;
        document.getElementById('joinPrivateRoomPassword').focus();
    }

    clearChat() {
        document.getElementById('messagesContainer').innerHTML = '';
        document.getElementById('usersList').innerHTML = '';
        document.getElementById('roomUsersCount').textContent = '0 users online';
    }

    handleWelcome(data) {
        this.updateRoomList(data.rooms || []);
        this.updateUserList(data.users || []);
        this.updateRoomTypeDisplay();
        
        // Add system message
        if (this.currentRoomType === 'private' && this.isRoomOwner) {
            this.addSystemMessage(`You created this private room. Share the room name and password with others to join.`, 'info');
        } else if (this.currentRoomType === 'private') {
            this.addSystemMessage(`You joined a private room.`, 'info');
        }
        
        this.showNotification(`Joined ${this.currentRoom} successfully!`, 'success');
    }

    handleRoomCreated(data) {
        this.showNotification(`Private room "${data.room}" created successfully!`, 'success');
    }

    handleUserJoined(data) {
        if (data.username !== this.currentUser) {
            this.addSystemMessage(`${data.username} joined the chat`, 'join');
            this.playNotificationSound();
        }
        this.updateUserList(data.users || []);
    }

    handleUserLeft(data) {
        if (data.username !== this.currentUser) {
            this.addSystemMessage(`${data.username} left the chat`, 'leave');
        }
        this.updateUserList(data.users || []);
    }

    handleNewMessage(data) {
        if (data.room === this.currentRoom) {
            this.addMessage(data.username, data.content, data.timestamp);
            if (data.username !== this.currentUser) {
                this.playNotificationSound();
            }
        }
    }

    handleUserTyping(data) {
        if (data.room === this.currentRoom && data.username !== this.currentUser) {
            this.updateTypingIndicator(data.username, data.isTyping || true);
        }
    }

    addMessage(username, content, timestamp) {
        const messagesContainer = document.getElementById('messagesContainer');
        const messageDiv = document.createElement('div');
        messageDiv.className = 'message';
        
        // Add sent/received class
        if (username === this.currentUser) {
            messageDiv.classList.add('sent');
        } else {
            messageDiv.classList.add('received');
        }
        
        const time = new Date(timestamp).toLocaleTimeString([], { 
            hour: '2-digit', 
            minute: '2-digit' 
        });
        
        // Format message content
        const formattedContent = this.formatMessage(content);
        
        messageDiv.innerHTML = `
            <div class="message-header">
                <div class="message-sender">
                    <div class="user-avatar">${username.charAt(0).toUpperCase()}</div>
                    ${username} ${username === this.currentUser ? '<span class="you-badge">(You)</span>' : ''}
                </div>
                <div class="message-time">${time}</div>
            </div>
            <div class="message-content">${formattedContent}</div>
        `;
        
        messagesContainer.appendChild(messageDiv);
        messagesContainer.scrollTop = messagesContainer.scrollHeight;
    }

    addSystemMessage(content, type = 'info') {
        const messagesContainer = document.getElementById('messagesContainer');
        const messageDiv = document.createElement('div');
        messageDiv.className = `message system system-${type}`;
        
        const icon = type === 'info' ? 'ℹ️' : type === 'join' ? '👋' : type === 'leave' ? '👋' : 'ℹ️';
        
        messageDiv.innerHTML = `
            <div class="message-content">
                <span class="system-icon">${icon}</span>
                ${content}
            </div>
        `;
        
        messagesContainer.appendChild(messageDiv);
        messagesContainer.scrollTop = messagesContainer.scrollHeight;
    }

    applyFormatting(formatType) {
        const input = document.getElementById('messageInput');
        const start = input.selectionStart;
        const end = input.selectionEnd;
        const selectedText = input.value.substring(start, end);
        
        let formattedText = '';
        let newCursorPos = start;
        
        const beforeText = input.value.substring(0, start);
        const afterText = input.value.substring(end);
        
        switch(formatType) {
            case 'bold':
                if (selectedText) {
                    formattedText = `**${selectedText}**`;
                    newCursorPos = start + formattedText.length;
                } else {
                    formattedText = '****';
                    newCursorPos = start + 2;
                }
                break;
                
            case 'italic':
                if (selectedText) {
                    formattedText = `*${selectedText}*`;
                    newCursorPos = start + formattedText.length;
                } else {
                    formattedText = '**';
                    newCursorPos = start + 1;
                }
                break;
                
            case 'link':
                const url = prompt('Enter URL:', 'https://example.com');
                if (!url) return;
                
                if (selectedText) {
                    formattedText = `[${selectedText}](${url})`;
                    newCursorPos = start + formattedText.length;
                } else {
                    formattedText = `[link text](${url})`;
                    newCursorPos = start + 11;
                }
                break;
                
            case 'code':
                if (selectedText) {
                    formattedText = `\`${selectedText}\``;
                    newCursorPos = start + formattedText.length;
                } else {
                    formattedText = '``';
                    newCursorPos = start + 1;
                }
                break;
        }
        
        input.value = beforeText + formattedText + afterText;
        input.setSelectionRange(newCursorPos, newCursorPos);
        input.focus();
        input.dispatchEvent(new Event('input'));
    }

    formatMessage(text) {
        const tempDiv = document.createElement('div');
        tempDiv.textContent = text;
        let safeText = tempDiv.innerHTML;
        
        safeText = safeText.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
        safeText = safeText.replace(/(?<!\*)\*([^*\n]+?)\*(?!\*)/g, '<em>$1</em>');
        safeText = safeText.replace(/`([^`\n]+?)`/g, '<code>$1</code>');
        safeText = safeText.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
        safeText = safeText.replace(/\n/g, '<br>');
        
        return safeText;
    }

    updateRoomList(rooms) {
        const roomsList = document.getElementById('roomsList');
        roomsList.innerHTML = '';
        
        rooms.forEach(room => {
            const roomDiv = document.createElement('div');
            roomDiv.className = `room-item ${room.name === this.currentRoom ? 'active' : ''}`;
            
            const roomIcon = room.isPrivate ? 
                `<i class="fas fa-lock"></i>` : 
                `<i class="fas fa-hashtag"></i>`;
            
            roomDiv.innerHTML = `
                <span class="room-name">${roomIcon} ${room.name}</span>
                <span class="room-users">${room.userCount}</span>
            `;
            
            roomDiv.addEventListener('click', () => this.joinRoom(room.name));
            roomsList.appendChild(roomDiv);
        });
    }

    updateUserList(users) {
        const usersList = document.getElementById('usersList');
        usersList.innerHTML = '';
        
        users.forEach(user => {
            const cleanUser = user.replace(/\s+/g, ' ').trim();
            
            const userDiv = document.createElement('div');
            userDiv.className = 'user-item';
            userDiv.innerHTML = `
                <div class="user-avatar">${cleanUser.charAt(0).toUpperCase()}</div>
                <span class="username">${cleanUser} ${cleanUser === this.currentUser ? '<span class="you-badge">(You)</span>' : ''}</span>
            `;
            usersList.appendChild(userDiv);
        });
        
        document.getElementById('roomUsersCount').textContent = `${users.length} user${users.length !== 1 ? 's' : ''} online`;
    }

    updateTypingIndicator(username, isTyping) {
        const indicator = document.getElementById('typingIndicator');
        
        if (isTyping) {
            this.typingUsers.add(username);
        } else {
            this.typingUsers.delete(username);
        }
        
        if (this.typingUsers.size > 0) {
            const users = Array.from(this.typingUsers);
            let text = '';
            
            if (users.length === 1) {
                text = `${users[0]} is typing...`;
            } else if (users.length === 2) {
                text = `${users[0]} and ${users[1]} are typing...`;
            } else {
                text = `${users[0]} and ${users.length - 1} others are typing...`;
            }
            
            indicator.textContent = text;
            indicator.style.opacity = '1';
        } else {
            indicator.style.opacity = '0';
        }
    }

    updateConnectionStatus(status, text) {
        const indicator = document.getElementById('statusIndicator');
        const statusText = document.getElementById('statusText');
        
        indicator.className = 'status-indicator ' + status;
        statusText.textContent = text;
    }

    clearCurrentChat() {
        if (confirm('Are you sure you want to clear all messages in this chat?')) {
            document.getElementById('messagesContainer').innerHTML = '';
            this.addSystemMessage('Chat cleared', 'info');
        }
    }

    showFormattingHelp() {
        this.showNotification(`
Formatting Guide:
• **bold** - Bold text
• *italic* - Italic text  
• [text](url) - Links
• \`code\` - Inline code

Press Enter to send, Shift+Enter for new line
        `.trim(), 'info');
    }

    logout() {
        if (this.socket && this.socket.readyState === WebSocket.OPEN) {
            this.socket.send(JSON.stringify({
                type: 'leave',
                username: this.currentUser,
                room: this.currentRoom
            }));
            this.socket.close();
        }
        
        // Clear intervals
        if (this.keepAliveInterval) {
            clearInterval(this.keepAliveInterval);
        }
        
        // Clear auth modal
        document.getElementById('authModal').style.display = 'flex';
        document.getElementById('chatContainer').style.display = 'none';
        document.getElementById('username').value = '';
        document.getElementById('roomAction').value = '';
        this.handleRoomActionSelection('');
        this.clearErrorMessages();
        
        this.currentUser = null;
        this.currentRoom = 'random';
        this.currentRoomType = 'public';
        this.isRoomOwner = false;
        
        this.showNotification('Logged out successfully', 'success');
    }

    playNotificationSound() {
        const audio = document.getElementById('notificationSound');
        if (audio) {
            audio.currentTime = 0;
            audio.play().catch(e => {
                console.log('Audio play failed:', e);
                // Silent fail for browsers that block autoplay
            });
        }
    }

    showError(message, elementId = null) {
        if (elementId) {
            const errorElement = document.getElementById(elementId);
            errorElement.textContent = message;
            errorElement.style.display = 'block';
            errorElement.style.animation = 'shake 0.5s ease-in-out';
            
            setTimeout(() => {
                errorElement.style.animation = '';
            }, 500);
        } else {
            this.showNotification(message, 'error');
        }
    }

    showNotification(message, type = 'info') {
        // Remove existing notifications
        document.querySelectorAll('.notification').forEach(n => n.remove());
        
        const notification = document.createElement('div');
        notification.className = `notification notification-${type}`;
        
        const icon = type === 'success' ? '✅' : type === 'error' ? '❌' : type === 'warning' ? '⚠️' : 'ℹ️';
        
        notification.innerHTML = `
            <div class="notification-content">
                <span class="notification-icon">${icon}</span>
                <span class="notification-text">${message}</span>
            </div>
        `;
        
        document.body.appendChild(notification);
        
        // Auto-remove after 4 seconds
        setTimeout(() => {
            notification.style.opacity = '0';
            notification.style.transform = 'translateY(-20px)';
            setTimeout(() => notification.remove(), 300);
        }, 4000);
    }

    loadFromLocalStorage() {
        const savedUsername = localStorage.getItem('chatUsername');
        
        if (savedUsername) {
            document.getElementById('username').value = savedUsername;
        }
    }
}

// Initialize the chat application
document.addEventListener('DOMContentLoaded', () => {
    window.chatApp = new ChatApplication();
});
const WebSocket = require('ws');
const http = require('http');
const path = require('path');
const fs = require('fs');

// Create HTTP server
const server = http.createServer((req, res) => {
    // Serve a simple response for health checks
    if (req.url === '/health' || req.url === '/') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ 
            status: 'ok', 
            service: 'Chat WebSocket Server',
            timestamp: new Date().toISOString(),
            websocket: 'active'
        }));
        return;
    }
    
    // Serve static files if public directory exists
    const publicPath = path.join(__dirname, 'public');
    if (fs.existsSync(publicPath)) {
        let filePath = req.url === '/' ? 'index.html' : req.url;
        filePath = path.join(publicPath, filePath);
        
        fs.readFile(filePath, (err, data) => {
            if (err) {
                res.writeHead(404, { 'Content-Type': 'text/plain' });
                res.end('Not Found');
            } else {
                const ext = path.extname(filePath);
                const contentType = {
                    '.html': 'text/html',
                    '.css': 'text/css',
                    '.js': 'text/javascript',
                    '.json': 'application/json',
                    '.png': 'image/png',
                    '.jpg': 'image/jpeg',
                    '.ico': 'image/x-icon'
                }[ext] || 'text/plain';
                
                res.writeHead(200, { 'Content-Type': contentType });
                res.end(data);
            }
        });
    } else {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(`
            <!DOCTYPE html>
            <html>
            <head>
                <title>Chat WebSocket Server</title>
                <style>
                    body { font-family: Arial, sans-serif; text-align: center; padding: 50px; }
                    h1 { color: #333; }
                    .status { background: #4CAF50; color: white; padding: 10px; border-radius: 5px; display: inline-block; }
                </style>
            </head>
            <body>
                <h1>Chat WebSocket Server</h1>
                <div class="status">✓ Server is running</div>
                <p>WebSocket endpoint: <code>ws://${req.headers.host}</code></p>
                <p>Connect using WebSocket client to start chatting</p>
            </body>
            </html>
        `);
    }
});

// Create WebSocket server
const wss = new WebSocket.Server({ server });

// Store rooms with their users, messages, and passwords
const rooms = new Map(); // room -> { users: Set, messages: Array, password: string, owner: string, isPrivate: boolean }

// Store client connections
const clients = new Map(); // ws -> { username, room }

// Initialize only random public room
rooms.set('random', { 
    users: new Set(), 
    messages: [], 
    password: null, 
    owner: null, 
    isPrivate: false 
});

wss.on('connection', (ws) => {
    console.log('New client connected');
    
    ws.on('message', (data) => {
        try {
            const message = JSON.parse(data);
            handleMessage(ws, message);
        } catch (error) {
            console.error('Error parsing message:', error);
        }
    });
    
    ws.on('close', () => {
        handleDisconnect(ws);
    });
});

function handleMessage(ws, message) {
    switch (message.type) {
        case 'join':
            handleJoin(ws, message);
            break;
        case 'switch_room':
            handleSwitchRoom(ws, message);
            break;
        case 'message':
            handleChatMessage(ws, message);
            break;
        case 'typing':
            handleTyping(ws, message);
            break;
        case 'stop_typing':
            handleStopTyping(ws, message);
            break;
        case 'leave':
            handleLeave(ws, message);
            break;
    }
}

function handleJoin(ws, message) {
    const { username, room, password, isPrivate, isOwner } = message;
    
    // Clean username
    const cleanUsername = username.replace(/\s+/g, ' ').trim();
    
    // Check if room exists, create if it's a private room
    if (!rooms.has(room)) {
        if (isPrivate && isOwner) {
            // Create new private room
            rooms.set(room, { 
                users: new Set(), 
                messages: [], 
                password: password, 
                owner: cleanUsername, 
                isPrivate: true 
            });
            
            // Notify client about room creation
            ws.send(JSON.stringify({
                type: 'room_created',
                room: room,
                message: 'Private room created successfully'
            }));
        } else {
            // Trying to join non-existent room
            ws.send(JSON.stringify({
                type: 'error',
                message: `Room "${room}" does not exist.`
            }));
            return;
        }
    }
    
    const roomData = rooms.get(room);
    
    // Check if room is private and requires password
    if (roomData.isPrivate) {
        // Owner doesn't need password check
        if (cleanUsername !== roomData.owner) {
            if (!password || password !== roomData.password) {
                ws.send(JSON.stringify({
                    type: 'error',
                    message: 'Incorrect password for private room.'
                }));
                return;
            }
        }
    }
    
    // Check if username already exists IN THIS ROOM
    if (roomData.users.has(cleanUsername)) {
        ws.send(JSON.stringify({
            type: 'error',
            message: `Username "${cleanUsername}" is already taken in #${room}. Please choose a different name.`
        }));
        return;
    }
    
    // Store client connection
    clients.set(ws, { username: cleanUsername, room: room });
    
    // Add user to room
    roomData.users.add(cleanUsername);
    
    // Send welcome message to client
    ws.send(JSON.stringify({
        type: 'welcome',
        room: room,
        userCount: roomData.users.size,
        users: Array.from(roomData.users),
        rooms: getRoomList(),
        messages: roomData.messages.slice(-50)
    }));
    
    // Notify other users IN THIS ROOM about new user
    broadcastToRoom(room, {
        type: 'user_joined',
        username: cleanUsername,
        users: Array.from(roomData.users),
        timestamp: new Date().toISOString()
    }, ws);
    
    // Update room list for all clients
    broadcastRoomListToAll();
    
    console.log(`${cleanUsername} joined ${room} (${roomData.isPrivate ? 'Private' : 'Public'}, Users: ${roomData.users.size})`);
}

function handleSwitchRoom(ws, message) {
    const { username, oldRoom, newRoom, password } = message;
    const client = clients.get(ws);
    
    if (!client) return;
    
    // Clean username
    const cleanUsername = username.replace(/\s+/g, ' ').trim();
    
    // Don't switch if same room
    if (oldRoom === newRoom) return;
    
    console.log(`${cleanUsername} switching from ${oldRoom} to ${newRoom}`);
    
    // Remove user from old room
    if (rooms.has(oldRoom)) {
        const oldRoomData = rooms.get(oldRoom);
        oldRoomData.users.delete(cleanUsername);
        
        // Notify old room that user left
        broadcastToRoom(oldRoom, {
            type: 'user_left',
            username: cleanUsername,
            users: Array.from(oldRoomData.users),
            timestamp: new Date().toISOString()
        });
        
        console.log(`${cleanUsername} removed from ${oldRoom} (Now: ${oldRoomData.users.size} users)`);
    }
    
    // Check if new room exists
    if (!rooms.has(newRoom)) {
        ws.send(JSON.stringify({
            type: 'error',
            message: `Room "${newRoom}" does not exist.`
        }));
        return;
    }
    
    const newRoomData = rooms.get(newRoom);
    
    // Check password for private rooms
    if (newRoomData.isPrivate && cleanUsername !== newRoomData.owner) {
        if (!password || password !== newRoomData.password) {
            ws.send(JSON.stringify({
                type: 'error',
                message: 'Incorrect password for private room.'
            }));
            return;
        }
    }
    
    // Check if username already exists IN NEW ROOM
    if (newRoomData.users.has(cleanUsername)) {
        ws.send(JSON.stringify({
            type: 'error',
            message: `Username "${cleanUsername}" is already taken in #${newRoom}. Please choose a different name.`
        }));
        return;
    }
    
    // Add user to new room
    newRoomData.users.add(cleanUsername);
    
    // Update client info
    client.username = cleanUsername;
    client.room = newRoom;
    
    // Send room info to switching client
    ws.send(JSON.stringify({
        type: 'welcome',
        room: newRoom,
        userCount: newRoomData.users.size,
        users: Array.from(newRoomData.users),
        rooms: getRoomList(),
        messages: newRoomData.messages.slice(-50)
    }));
    
    // Notify new room that user joined
    broadcastToRoom(newRoom, {
        type: 'user_joined',
        username: cleanUsername,
        users: Array.from(newRoomData.users),
        timestamp: new Date().toISOString()
    }, ws);
    
    // Update room list for all clients
    broadcastRoomListToAll();
    
    console.log(`${cleanUsername} added to ${newRoom} (Now: ${newRoomData.users.size} users)`);
}

function handleChatMessage(ws, message) {
    const client = clients.get(ws);
    if (!client) return;
    
    const { username, room, content, timestamp } = message;
    
    // Validate message
    if (!content || content.trim().length === 0) return;
    
    // Clean username
    const cleanUsername = username.replace(/\s+/g, ' ').trim();
    
    // Store message in room history
    const roomData = rooms.get(room);
    
    const messageObj = {
        type: 'message',
        username: cleanUsername,
        room: room,
        content: content,
        timestamp: timestamp || new Date().toISOString()
    };
    
    roomData.messages.push(messageObj);
    
    // Keep only last 100 messages per room
    if (roomData.messages.length > 100) {
        roomData.messages = roomData.messages.slice(-100);
    }
    
    // Broadcast to THIS ROOM ONLY
    broadcastToRoom(room, messageObj);
}

function handleTyping(ws, message) {
    const client = clients.get(ws);
    if (!client) return;
    
    broadcastToRoom(client.room, {
        type: 'typing',
        username: client.username,
        room: client.room,
        isTyping: true
    }, ws);
}

function handleStopTyping(ws, message) {
    const client = clients.get(ws);
    if (!client) return;
    
    broadcastToRoom(client.room, {
        type: 'typing',
        username: client.username,
        room: client.room,
        isTyping: false
    }, ws);
}

function handleLeave(ws, message) {
    handleDisconnect(ws);
}

function handleDisconnect(ws) {
    const client = clients.get(ws);
    if (!client) return;
    
    const { username, room } = client;
    
    // Clean username
    const cleanUsername = username.replace(/\s+/g, ' ').trim();
    
    // Remove user from room
    if (rooms.has(room)) {
        const roomData = rooms.get(room);
        roomData.users.delete(cleanUsername);
        
        // Notify room
        broadcastToRoom(room, {
            type: 'user_left',
            username: cleanUsername,
            users: Array.from(roomData.users),
            timestamp: new Date().toISOString()
        });
    }
    
    // Clean up client connection
    clients.delete(ws);
    
    // Remove private room if owner leaves and room is empty
    if (rooms.has(room)) {
        const roomData = rooms.get(room);
        if (roomData.isPrivate && cleanUsername === roomData.owner && roomData.users.size === 0) {
            rooms.delete(room);
            console.log(`Private room "${room}" deleted (owner left)`);
        }
    }
    
    // Update room list for all clients
    broadcastRoomListToAll();
    
    console.log(`${cleanUsername} disconnected from ${room}`);
}

function broadcastToRoom(room, message, excludeWs = null) {
    if (!rooms.has(room)) return;
    
    const roomData = rooms.get(room);
    const messageStr = JSON.stringify(message);
    
    // Send to all users in THIS ROOM ONLY
    roomData.users.forEach(username => {
        clients.forEach((clientInfo, ws) => {
            if (clientInfo.username === username && ws.readyState === WebSocket.OPEN) {
                if (!excludeWs || ws !== excludeWs) {
                    ws.send(messageStr);
                }
            }
        });
    });
}

function getRoomList() {
    return Array.from(rooms.entries()).map(([name, roomData]) => ({
        name,
        userCount: roomData.users.size,
        isPrivate: roomData.isPrivate
    }));
}

function broadcastRoomListToAll() {
    const roomListMessage = JSON.stringify({
        type: 'room_list',
        rooms: getRoomList()
    });
    
    // Send to all connected clients
    clients.forEach((clientInfo, ws) => {
        if (ws.readyState === WebSocket.OPEN) {
            ws.send(roomListMessage);
        }
    });
}

// Start server - IMPORTANT: Use environment PORT
const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
    console.log(`✅ Server is running on port ${PORT}`);
    console.log(`🌐 HTTP Server: http://0.0.0.0:${PORT}`);
    console.log(`🔗 WebSocket Server: ws://0.0.0.0:${PORT}`);
    console.log(`🏠 Health check: http://0.0.0.0:${PORT}/health`);
});

// Periodically update room list
setInterval(() => {
    broadcastRoomListToAll();
}, 10000);
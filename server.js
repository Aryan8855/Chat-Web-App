const WebSocket = require('ws');
const http = require('http');
const fs = require('fs');
const path = require('path');

// Create HTTP server with request handling
const server = http.createServer((req, res) => {
    // Set CORS headers
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Request-Method', '*');
    res.setHeader('Access-Control-Allow-Methods', 'OPTIONS, GET');
    res.setHeader('Access-Control-Allow-Headers', '*');
    
    if (req.method === 'OPTIONS') {
        res.writeHead(200);
        res.end();
        return;
    }
    
    // Serve static files
    const filePath = req.url === '/' ? '/index.html' : req.url;
    const extname = path.extname(filePath);
    let contentType = 'text/html';
    
    switch (extname) {
        case '.js':
            contentType = 'text/javascript';
            break;
        case '.css':
            contentType = 'text/css';
            break;
        case '.json':
            contentType = 'application/json';
            break;
        case '.png':
            contentType = 'image/png';
            break;
        case '.jpg':
            contentType = 'image/jpg';
            break;
    }
    
    // Read and serve file
    const fullPath = path.join(__dirname, filePath === '/' ? 'index.html' : filePath.slice(1));
    
    fs.readFile(fullPath, (error, content) => {
        if (error) {
            if(error.code == 'ENOENT') {
                // If file not found, serve index.html for SPA routing
                fs.readFile(path.join(__dirname, 'index.html'), (err, data) => {
                    if (err) {
                        res.writeHead(500);
                        res.end('Error loading index.html');
                    } else {
                        res.writeHead(200, { 'Content-Type': 'text/html' });
                        res.end(data, 'utf-8');
                    }
                });
            } else {
                res.writeHead(500);
                res.end('Server Error: ' + error.code);
            }
        } else {
            res.writeHead(200, { 'Content-Type': contentType });
            res.end(content, 'utf-8');
        }
    });
});

const wss = new WebSocket.Server({ 
    server,
    // Handle CORS for WebSocket
    handleProtocols: (protocols) => protocols.includes('chat') ? 'chat' : false
});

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

// Handle WebSocket connections
wss.on('connection', (ws, req) => {
    console.log('New client connected from:', req.socket.remoteAddress);
    
    // Set up heartbeat/ping-pong
    ws.isAlive = true;
    ws.on('pong', () => {
        ws.isAlive = true;
    });
    
    ws.on('message', (data) => {
        try {
            const message = JSON.parse(data);
            handleMessage(ws, message);
        } catch (error) {
            console.error('Error parsing message:', error);
            ws.send(JSON.stringify({
                type: 'error',
                message: 'Invalid message format'
            }));
        }
    });
    
    ws.on('close', () => {
        handleDisconnect(ws);
    });
    
    ws.on('error', (error) => {
        console.error('WebSocket error:', error);
    });
});

// Heartbeat interval to check for dead connections
const interval = setInterval(() => {
    wss.clients.forEach((ws) => {
        if (ws.isAlive === false) {
            console.log('Terminating dead connection');
            handleDisconnect(ws);
            return ws.terminate();
        }
        
        ws.isAlive = false;
        ws.ping();
    });
}, 30000);

// Clean up interval on server close
wss.on('close', () => {
    clearInterval(interval);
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
        case 'ping':
            // Respond to ping for keep-alive
            ws.send(JSON.stringify({ type: 'pong' }));
            break;
        default:
            console.log('Unknown message type:', message.type);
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

// Start server
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
    console.log(`HTTP: http://localhost:${PORT}`);
    console.log(`WebSocket: ws://localhost:${PORT}`);
    console.log('Available rooms: random (public)');
});

// Handle graceful shutdown
process.on('SIGINT', () => {
    console.log('Shutting down server...');
    wss.close(() => {
        console.log('WebSocket server closed');
        server.close(() => {
            console.log('HTTP server closed');
            process.exit(0);
        });
    });
});

// Periodically update room list
setInterval(() => {
    broadcastRoomListToAll();
}, 10000);
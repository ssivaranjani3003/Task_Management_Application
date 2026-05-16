const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

// Security headers
app.use(helmet({ contentSecurityPolicy: false }));

// CORS — restrict in production
const allowedOrigin = process.env.ALLOWED_ORIGIN || '*';
app.use(cors({ origin: allowedOrigin }));

app.use(express.json({ limit: '50kb' }));
app.use(express.static(path.join(__dirname, '../public')));

// Rate limit auth routes: max 20 requests per 15 min per IP
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: 'Too many requests, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Track connected clients by userId for scoped broadcasts
const userSockets = new Map(); // userId -> Set<ws>

wss.on('connection', (ws) => {
  ws.userId = null;
  ws.send(JSON.stringify({ type: 'connected' }));

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw);
      if (msg.type === 'auth' && msg.userId) {
        ws.userId = msg.userId;
        if (!userSockets.has(msg.userId)) userSockets.set(msg.userId, new Set());
        userSockets.get(msg.userId).add(ws);
      }
    } catch {}
  });

  ws.on('close', () => {
    if (ws.userId && userSockets.has(ws.userId)) {
      userSockets.get(ws.userId).delete(ws);
      if (userSockets.get(ws.userId).size === 0) userSockets.delete(ws.userId);
    }
  });
});

// Broadcast only to a specific user's sockets
app.use((req, _res, next) => {
  req.broadcastToUser = (userId, data) => {
    const msg = JSON.stringify(data);
    const sockets = userSockets.get(userId);
    if (sockets) sockets.forEach(client => { if (client.readyState === 1) client.send(msg); });
  };
  next();
});

app.use('/api/auth', authLimiter, require('./routes/authRoutes'));
app.use('/api/tasks', require('./routes/taskRoutes'));

app.get('*', (_req, res) => res.sendFile(path.join(__dirname, '../public/index.html')));

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));

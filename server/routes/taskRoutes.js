const router = require('express').Router();
const db = require('../db');
const { authMiddleware } = require('../auth');

router.use(authMiddleware);

function getTask(id, userId) {
  const task = db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(id, userId);
  if (!task) return null;
  task.subtasks = db.prepare('SELECT * FROM subtasks WHERE task_id = ? ORDER BY created_at ASC').all(id);
  return task;
}

function logActivity(taskId, userId, action, detail = '') {
  db.prepare('INSERT INTO activity (task_id, user_id, action, detail) VALUES (?, ?, ?, ?)').run(taskId, userId, action, detail);
}

// GET all tasks
router.get('/', (req, res) => {
  const tasks = db.prepare('SELECT * FROM tasks WHERE user_id = ? ORDER BY position ASC, created_at DESC').all(req.user.id);
  tasks.forEach(t => { t.subtasks = db.prepare('SELECT * FROM subtasks WHERE task_id = ? ORDER BY created_at ASC').all(t.id); });
  res.json(tasks);
});

// POST create task
router.post('/', (req, res) => {
  const { title, description = '', status = 'todo', priority = 'medium', due_date = null, tags = '' } = req.body;
  if (!title?.trim()) return res.status(400).json({ error: 'Title is required' });
  if (title.length > 120) return res.status(400).json({ error: 'Title must be under 120 characters' });

  const maxPos = db.prepare('SELECT MAX(position) as m FROM tasks WHERE user_id = ? AND status = ?').get(req.user.id, status);
  const position = (maxPos.m ?? -1) + 1;

  const result = db.prepare(
    'INSERT INTO tasks (user_id, title, description, status, priority, due_date, tags, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(req.user.id, title.trim(), description.trim(), status, priority, due_date || null, tags.trim(), position);

  const task = getTask(result.lastInsertRowid, req.user.id);
  logActivity(task.id, req.user.id, 'created', title.trim());
  req.broadcastToUser(req.user.id, { type: 'task:created', task });
  res.status(201).json(task);
});

// PUT update task
router.put('/:id', (req, res) => {
  const task = db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });

  const { title, description, status, priority, tags } = req.body;
  const due_date = Object.prototype.hasOwnProperty.call(req.body, 'due_date') ? (req.body.due_date || null) : task.due_date;

  if (title !== undefined && title.length > 120) return res.status(400).json({ error: 'Title must be under 120 characters' });

  // If status changed, move to end of new column
  let position = task.position;
  if (status && status !== task.status) {
    const maxPos = db.prepare('SELECT MAX(position) as m FROM tasks WHERE user_id = ? AND status = ?').get(req.user.id, status);
    position = (maxPos.m ?? -1) + 1;
  }

  db.prepare(`UPDATE tasks SET
    title = COALESCE(?, title),
    description = COALESCE(?, description),
    status = COALESCE(?, status),
    priority = COALESCE(?, priority),
    due_date = ?,
    tags = COALESCE(?, tags),
    position = ?,
    updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND user_id = ?`
  ).run(title ?? null, description ?? null, status ?? null, priority ?? null, due_date, tags ?? null, position, req.params.id, req.user.id);

  const changes = [];
  if (status && status !== task.status) changes.push(`status → ${status}`);
  if (priority && priority !== task.priority) changes.push(`priority → ${priority}`);
  if (changes.length) logActivity(task.id, req.user.id, 'updated', changes.join(', '));

  const updated = getTask(req.params.id, req.user.id);
  req.broadcastToUser(req.user.id, { type: 'task:updated', task: updated });
  res.json(updated);
});

// DELETE task
router.delete('/:id', (req, res) => {
  const task = db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });

  db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  req.broadcastToUser(req.user.id, { type: 'task:deleted', id: Number(req.params.id) });
  res.json({ success: true });
});

// GET activity log for a task
router.get('/:id/activity', (req, res) => {
  const task = db.prepare('SELECT id FROM tasks WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });
  const log = db.prepare('SELECT * FROM activity WHERE task_id = ? ORDER BY created_at DESC LIMIT 20').all(req.params.id);
  res.json(log);
});

// POST add subtask
router.post('/:id/subtasks', (req, res) => {
  const task = db.prepare('SELECT id FROM tasks WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });
  const { title } = req.body;
  if (!title?.trim()) return res.status(400).json({ error: 'Subtask title required' });

  const result = db.prepare('INSERT INTO subtasks (task_id, user_id, title) VALUES (?, ?, ?)').run(req.params.id, req.user.id, title.trim());
  const subtask = db.prepare('SELECT * FROM subtasks WHERE id = ?').get(result.lastInsertRowid);

  const updated = getTask(req.params.id, req.user.id);
  req.broadcastToUser(req.user.id, { type: 'task:updated', task: updated });
  res.status(201).json(subtask);
});

// PATCH toggle subtask
router.patch('/:id/subtasks/:sid', (req, res) => {
  const task = db.prepare('SELECT id FROM tasks WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });

  const sub = db.prepare('SELECT * FROM subtasks WHERE id = ? AND task_id = ?').get(req.params.sid, req.params.id);
  if (!sub) return res.status(404).json({ error: 'Subtask not found' });

  db.prepare('UPDATE subtasks SET done = ? WHERE id = ?').run(sub.done ? 0 : 1, sub.id);

  const updated = getTask(req.params.id, req.user.id);
  req.broadcastToUser(req.user.id, { type: 'task:updated', task: updated });
  res.json({ success: true });
});

// DELETE subtask
router.delete('/:id/subtasks/:sid', (req, res) => {
  const task = db.prepare('SELECT id FROM tasks WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });

  db.prepare('DELETE FROM subtasks WHERE id = ? AND task_id = ?').run(req.params.sid, req.params.id);

  const updated = getTask(req.params.id, req.user.id);
  req.broadcastToUser(req.user.id, { type: 'task:updated', task: updated });
  res.json({ success: true });
});

// POST reorder tasks within a column
router.post('/reorder', (req, res) => {
  const { status, ids } = req.body; // ids: ordered array of task ids
  if (!Array.isArray(ids)) return res.status(400).json({ error: 'ids must be an array' });

  const update = db.prepare('UPDATE tasks SET position = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ? AND status = ?');
  const reorderAll = db.transaction(() => {
    ids.forEach((id, idx) => update.run(idx, id, req.user.id, status));
  });
  reorderAll();

  const tasks = db.prepare('SELECT * FROM tasks WHERE user_id = ? ORDER BY position ASC, created_at DESC').all(req.user.id);
  tasks.forEach(t => { t.subtasks = db.prepare('SELECT * FROM subtasks WHERE task_id = ? ORDER BY created_at ASC').all(t.id); });
  req.broadcastToUser(req.user.id, { type: 'tasks:reordered', tasks });
  res.json({ success: true });
});

module.exports = router;

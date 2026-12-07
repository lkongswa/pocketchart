import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Plus, X, Check, GripVertical, Star, Pencil } from 'lucide-react';
import type { DashboardNote, DashboardTodo } from '../../shared/types';

/**
 * The dashboard's personal workspace: "My tasks" (your own list — nothing to do
 * with clinical documentation) and the Scratchpad. Two cards for the dashboard's
 * bottom row.
 */

/** Tasks shown before "See N more". */
const TASK_CAP = 10;

// ── Scratchpad ──

export function ScratchpadCard() {
  const [content, setContent] = useState('');
  const [saved, setSaved] = useState(true);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadedRef = useRef(false);

  useEffect(() => {
    window.api.scratchpad.get().then((note: DashboardNote | null) => {
      if (note) setContent(note.content);
      loadedRef.current = true;
    });
  }, []);

  // Debounced auto-save
  const save = useCallback((text: string) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    setSaved(false);
    timerRef.current = setTimeout(() => {
      window.api.scratchpad.save(text).then(() => setSaved(true));
    }, 500);
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setContent(val);
    if (loadedRef.current) save(val);
  };

  return (
    <div className="card dash-card" data-dash="scratchpad">
      <div className="dash-ch">
        <h2>Scratchpad</h2>
        <span className={`sub ml-auto ${saved ? '' : 'text-amber-500'}`}>{saved ? 'Saved' : 'Saving…'}</span>
      </div>
      <textarea
        className="dash-pad"
        placeholder="Quick notes, reminders, admin…"
        value={content}
        onChange={handleChange}
      />
    </div>
  );
}

// ── My tasks ──

export function TasksCard() {
  const [todos, setTodos] = useState<DashboardTodo[]>([]);
  const [newText, setNewText] = useState('');
  const [dragId, setDragId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editText, setEditText] = useState('');
  const [showAll, setShowAll] = useState(false);

  const loadTodos = useCallback(() => {
    window.api.dashboardTodos.list().then(setTodos);
  }, []);

  useEffect(() => { loadTodos(); }, [loadTodos]);

  const addTodo = async () => {
    const text = newText.trim();
    if (!text) return;
    await window.api.dashboardTodos.create(text);
    setNewText('');
    loadTodos();
  };

  const toggleComplete = async (todo: DashboardTodo) => {
    await window.api.dashboardTodos.update(todo.id, { completed: todo.completed ? 0 : 1 });
    loadTodos();
  };

  const deleteTodo = async (id: number) => {
    await window.api.dashboardTodos.delete(id);
    loadTodos();
  };

  const togglePriority = async (todo: DashboardTodo) => {
    await window.api.dashboardTodos.update(todo.id, { priority: todo.priority ? 0 : 1 });
    loadTodos();
  };

  const startEdit = (todo: DashboardTodo) => {
    setEditingId(todo.id);
    setEditText(todo.text);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditText('');
  };

  const saveEdit = async (id: number) => {
    const text = editText.trim();
    if (!text) { cancelEdit(); return; }
    await window.api.dashboardTodos.update(id, { text });
    setEditingId(null);
    setEditText('');
    loadTodos();
  };

  const handleEditKeyDown = (e: React.KeyboardEvent, id: number) => {
    if (e.key === 'Enter') { e.preventDefault(); saveEdit(id); }
    else if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); }
  };

  // Drag & drop reorder
  const handleDragStart = (e: React.DragEvent, id: number) => {
    setDragId(id);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleDrop = async (e: React.DragEvent, targetId: number) => {
    e.preventDefault();
    if (dragId === null || dragId === targetId) return;
    const items = [...todos];
    const fromIdx = items.findIndex((t) => t.id === dragId);
    const toIdx = items.findIndex((t) => t.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = items.splice(fromIdx, 1);
    items.splice(toIdx, 0, moved);
    await window.api.dashboardTodos.reorder(items.map((t, i) => ({ id: t.id, position: i })));
    setDragId(null);
    loadTodos();
  };

  // The list arrives open tasks first (starred on top), finished ones last —
  // so the cap keeps what still needs doing in view.
  const remaining = todos.filter((t) => !t.completed).length;
  const shown = showAll ? todos : todos.slice(0, TASK_CAP);
  const hidden = todos.length - shown.length;

  return (
    <div className="card dash-card" data-dash="tasks">
      <div className="dash-ch">
        <h2>My tasks</h2>
        <span className="dash-ct">{remaining}</span>
        <span className="sub">your own list</span>
      </div>

      <div className="dash-addtask">
        <input
          type="text"
          className="input flex-1 text-sm"
          placeholder="Add a task…"
          value={newText}
          onChange={(e) => setNewText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTodo(); } }}
        />
        <button type="button" className="btn-primary px-2 py-1.5 text-xs" onClick={addTodo} disabled={!newText.trim()} aria-label="Add task">
          <Plus size={14} />
        </button>
      </div>

      {todos.length === 0 && <div className="dash-empty">No tasks yet. Add one above.</div>}

      {shown.map((todo) => (
        <div
          key={todo.id}
          className={`group dash-task ${todo.priority ? 'star' : ''} ${todo.completed ? 'done' : ''} ${dragId === todo.id ? 'opacity-50' : ''}`}
          draggable={editingId !== todo.id}
          onDragStart={(e) => handleDragStart(e, todo.id)}
          onDragOver={handleDragOver}
          onDrop={(e) => handleDrop(e, todo.id)}
        >
          <GripVertical size={12} className="shrink-0 text-[var(--color-text-secondary)] opacity-0 group-hover:opacity-60 cursor-grab" />
          <button
            type="button"
            className={`shrink-0 w-4 h-4 rounded border flex items-center justify-center transition-colors ${
              todo.completed ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-gray-400 hover:border-teal-500'
            }`}
            onClick={() => toggleComplete(todo)}
            aria-label={todo.completed ? 'Mark not done' : 'Mark done'}
          >
            {todo.completed ? <Check size={10} /> : null}
          </button>
          {editingId === todo.id ? (
            <input
              type="text"
              autoFocus
              className="input flex-1 text-sm py-1"
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              onKeyDown={(e) => handleEditKeyDown(e, todo.id)}
              onBlur={() => saveEdit(todo.id)}
            />
          ) : (
            <span className="txt cursor-text" onDoubleClick={() => startEdit(todo)} title="Double-click to edit">{todo.text}</span>
          )}
          {editingId !== todo.id && (
            <>
              <button
                type="button"
                className="shrink-0 opacity-0 group-hover:opacity-100 text-[var(--color-text-secondary)] hover:text-teal-500 transition-all"
                onClick={() => startEdit(todo)}
                title="Edit task"
              >
                <Pencil size={13} />
              </button>
              <button
                type="button"
                className={`shrink-0 transition-all ${
                  todo.priority
                    ? 'text-amber-400 hover:text-amber-500'
                    : 'opacity-0 group-hover:opacity-60 text-[var(--color-text-secondary)] hover:text-amber-400'
                }`}
                onClick={() => togglePriority(todo)}
                title={todo.priority ? 'Remove priority' : 'Mark as priority'}
              >
                <Star size={14} fill={todo.priority ? 'currentColor' : 'none'} />
              </button>
              <button
                type="button"
                className="shrink-0 opacity-0 group-hover:opacity-100 text-[var(--color-text-secondary)] hover:text-red-500 transition-all"
                onClick={() => deleteTodo(todo.id)}
                title="Delete task"
              >
                <X size={14} />
              </button>
            </>
          )}
        </div>
      ))}

      {hidden > 0 && (
        <button type="button" className="dash-more wide" onClick={() => setShowAll(true)}>See {hidden} more</button>
      )}
      {showAll && todos.length > TASK_CAP && (
        <button type="button" className="dash-more wide" onClick={() => setShowAll(false)}>Show fewer</button>
      )}
    </div>
  );
}

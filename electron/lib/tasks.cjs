'use strict';

const crypto = require('node:crypto');
const { cleanError } = require('./util.cjs');

class TaskManager {
  constructor(emit) {
    this.emit = emit || (() => {});
    this.tasks = new Map();
    this.activeKeys = new Map();
  }

  list() {
    return Array.from(this.tasks.values()).sort((a, b) => b.createdAt - a.createdAt).map((t) => ({ ...t }));
  }

  push(task, immediate = false) {
    this.tasks.set(task.id, task);
    if (immediate) {
      if (task._timer) clearTimeout(task._timer);
      task._timer = null;
      task._dirty = false;
      this.emit('task:update', { ...task });
      return;
    }
    task._dirty = true;
    if (task._timer) return;
    task._timer = setTimeout(() => {
      task._timer = null;
      if (!task._dirty) return;
      task._dirty = false;
      this.emit('task:update', { ...task });
    }, 80);
  }

  async run(options, work) {
    const key = options.key || null;
    if (key && this.activeKeys.has(key)) {
      throw new Error('这个任务已经在进行中，请稍候');
    }
    const now = Date.now();
    const task = {
      id: crypto.randomUUID(),
      type: options.type || 'install',
      title: options.title || '正在处理',
      subtitle: options.subtitle || '',
      progress: 0,
      status: 'running',
      detail: '',
      error: null,
      createdAt: now,
      updatedAt: now,
      _timer: null,
      _dirty: false,
    };
    if (key) this.activeKeys.set(key, task.id);
    this.push(task, true);

    const ctx = {
      id: task.id,
      progress: (percent, subtitle) => {
        if (typeof percent === 'number' && Number.isFinite(percent)) {
          task.progress = Math.max(0, Math.min(100, percent));
        } else {
          task.progress = null;
        }
        if (subtitle !== undefined) task.subtitle = String(subtitle);
        task.updatedAt = Date.now();
        this.push(task);
      },
      detail: (text) => {
        task.detail = String(text).slice(0, 500);
        task.updatedAt = Date.now();
        this.push(task);
      },
      setTitle: (title, subtitle) => {
        task.title = title;
        if (subtitle !== undefined) task.subtitle = subtitle;
        task.updatedAt = Date.now();
        this.push(task);
      },
    };

    try {
      const result = await work(ctx);
      task.status = 'done';
      task.progress = 100;
      task.subtitle = options.doneText || '已完成';
      task.detail = '';
      task.updatedAt = Date.now();
      this.push(task, true);
      return result;
    } catch (error) {
      task.status = 'error';
      task.error = cleanError(error);
      task.subtitle = '任务失败';
      task.updatedAt = Date.now();
      this.push(task, true);
      throw error;
    } finally {
      task._timer = null;
      if (key && this.activeKeys.get(key) === task.id) this.activeKeys.delete(key);
    }
  }

  dismiss(id) {
    const task = this.tasks.get(id);
    if (!task || task.status === 'running') return false;
    if (task._timer) clearTimeout(task._timer);
    this.tasks.delete(id);
    return true;
  }

  findActive(key) {
    const id = this.activeKeys.get(key);
    if (!id) return null;
    return this.tasks.get(id) || null;
  }
}

module.exports = { TaskManager };

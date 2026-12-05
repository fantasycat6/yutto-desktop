'use strict';

const WebSocket = require('ws');

class RpcClient {
  constructor(url, token) {
    this.url = url;
    this.token = token;
    this.nextId = 1;
    this.pending = new Map();
    this.notificationHandlers = new Set();
    this.closeHandlers = new Set();
    this.ws = null;
    this.info = null;
  }

  onNotification(handler) {
    this.notificationHandlers.add(handler);
    return () => this.notificationHandlers.delete(handler);
  }

  onClose(handler) {
    this.closeHandlers.add(handler);
    return () => this.closeHandlers.delete(handler);
  }

  connect(timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        resolve(this.info);
        return;
      }
      const ws = new WebSocket(this.url, { handshakeTimeout: timeoutMs });
      this.ws = ws;
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('连接 yutto serve 超时'));
          ws.terminate();
        }
      }, timeoutMs);

      ws.on('message', (data) => this._handleMessage(data.toString()));

      ws.on('open', async () => {
        try {
          await this.call('server.authenticate', { token: this.token });
          this.info = await this.call('server.info');
          settled = true;
          clearTimeout(timer);
          resolve(this.info);
        } catch (error) {
          settled = true;
          clearTimeout(timer);
          reject(error);
        }
      });

      ws.on('error', (error) => {
        this._rejectAll(error);
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(error);
        }
      });

      ws.on('close', () => {
        if (this.ws === ws) {
          this._rejectAll(new Error('yutto serve 连接已关闭'));
          this.ws = null;
          this.info = null;
        }
        for (const handler of this.closeHandlers) {
          try { handler(); } catch (_) { /* keep other listeners alive */ }
        }
      });
    });
  }

  call(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error('尚未连接到 yutto serve'));
        return;
      }
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }), (error) => {
        if (error) {
          this.pending.delete(id);
          reject(error);
        }
      });
    });
  }

  notify(method, params = {}) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ jsonrpc: '2.0', method, params }));
    }
  }

  close() {
    const ws = this.ws;
    this.ws = null;
    this.info = null;
    this._rejectAll(new Error('连接已主动关闭'));
    if (ws) ws.terminate();
  }

  _handleMessage(raw) {
    let message;
    try {
      message = JSON.parse(raw);
    } catch (_) {
      return;
    }
    if (message.id !== undefined && (message.result !== undefined || message.error !== undefined)) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) {
        const error = new Error(message.error.message || 'RPC 调用失败');
        error.code = message.error.code;
        error.data = message.error.data;
        pending.reject(error);
      } else {
        pending.resolve(message.result);
      }
      return;
    }
    if (message.method) {
      for (const handler of this.notificationHandlers) {
        try {
          handler(message.method, message.params);
        } catch (_) {
          // keep the connection alive if a UI listener throws
        }
      }
    }
  }

  _rejectAll(error) {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }
}

module.exports = { RpcClient };

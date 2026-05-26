// Renderer'a / log pencerelerine yayınlanan tek noktalı log altyapısı.
// instagram_gui.py içindeki log_to_window / log_print muadili.

const { EventEmitter } = require('events');

class Logger extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(50);
  }

  log(operation, message, level = 'info') {
    const stamp = new Date().toISOString();
    const line = `[${stamp}] ${message}`;
    if (level === 'error') console.error(line);
    else console.log(line);
    this.emit('log', { operation, message, level, timestamp: stamp });
    this.emit(`log:${operation}`, { message, level, timestamp: stamp });
  }

  info(operation, message) { this.log(operation, message, 'info'); }
  warn(operation, message) { this.log(operation, message, 'warn'); }
  error(operation, message) { this.log(operation, message, 'error'); }
  success(operation, message) { this.log(operation, message, 'success'); }
}

module.exports = new Logger();

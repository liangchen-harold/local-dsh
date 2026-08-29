import { Logger, type Exporter } from '@deepseek-ai/cordis'
import type { Context } from '@deepseek-ai/cordis'

// Mirrors LoggerLevel from @deepseek-ai/cordis, which is a const enum and is
// therefore not available at runtime: ERROR=0, INFO=1, WARN=2, DEBUG=3.
// With the threshold set to WARN, messages at error/info/warn level are
// emitted and debug messages are skipped.
const LOG_LEVEL_WARN = 2

/**
 * Mirror the unified Cordis log stream to the process console output.
 *
 * The LoggerService is a single app-wide service, so the exporter registered
 * here receives every logger message from every plugin and the host itself —
 * not just this plugin's own log lines.
 *
 * In the desktop host the runtime process's stdout/stderr are redirected to
 * `logs/dsh.log`, so this persists the whole app log stream to that file
 * without any file management on this side; in development the same lines
 * appear on the terminal.
 */
export function registerLogExport(ctx: Context): void {
  const exporter: Exporter = {
    colors: 0,
    levels: { default: LOG_LEVEL_WARN },
    export(message) {
      const line = Logger.format(exporter, message)
      const record = `[${new Date(message.ts).toISOString()}] [${message.type}] ${message.name}: ${line}`
      if (message.type === 'error') console.error(record)
      else if (message.type === 'warn') console.warn(record)
      else console.log(record)
    },
  }
  ctx.effect(() => ctx.logger.exporter(exporter), 'local-dsh-models: mirror app logs to console')
}

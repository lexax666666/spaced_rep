import { Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { ProtocolError } from '@modelcontextprotocol/server';
import { Observable, throwError } from 'rxjs';

export const GENERAL_TOOL_ERROR = 'Something went wrong on our side. Try again later.';
/** How much of an error reaches the logs. */
export const MAX_LOGGED_ERROR_LENGTH = 2000;

/**
 * An error as one log line: its start, and the reason behind it. A failed
 * query carries its values, which can be a step type's whole code or a
 * user's card text, so the line is cut rather than written out in full.
 */
function forLog(exception: unknown): string {
  if (!(exception instanceof Error)) {
    return String(exception).slice(0, MAX_LOGGED_ERROR_LENGTH);
  }
  const text = exception.stack ?? `${exception.name}: ${exception.message}`;
  const start =
    text.length > MAX_LOGGED_ERROR_LENGTH
      ? `${text.slice(0, MAX_LOGGED_ERROR_LENGTH)}... (${text.length} characters in all)`
      : text;
  const cause =
    exception.cause instanceof Error
      ? ` | cause: ${exception.cause.message.slice(0, 300)}`
      : '';
  return `${start}${cause}`;
}

/**
 * Which errors a tool may show the model. Nest hides every error thrown from
 * an MCP tool by default, the 404s a model should read included; mcp-nest's
 * own McpExceptionFilter shows every message, a database error included. This
 * one sits between: a 4xx thrown on purpose by a service passes, anything
 * else is logged here, cut short, and reaches the model as a general message. An MCP
 * protocol error is not a tool failure and goes on unchanged, for mcp-nest to
 * answer as the protocol says.
 *
 * Put it on a tools controller with `@UseFilters(ToolErrorFilter)`.
 */
@Catch()
export class ToolErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('McpTool');

  catch(exception: unknown): Observable<never> {
    if (exception instanceof ProtocolError) {
      return throwError(() => exception);
    }
    if (exception instanceof HttpException && exception.getStatus() < 500) {
      return throwError(() => ({ status: 'error', message: exception.message }));
    }
    this.logger.error(`MCP tool failed: ${forLog(exception)}`);
    return throwError(() => ({ status: 'error', message: GENERAL_TOOL_ERROR }));
  }
}

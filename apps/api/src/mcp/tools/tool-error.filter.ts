import { Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { ProtocolError } from '@modelcontextprotocol/server';
import { Observable, throwError } from 'rxjs';

export const GENERAL_TOOL_ERROR = 'Something went wrong on our side. Try again later.';

/**
 * Which errors a tool may show the model. Nest hides every error thrown from
 * an MCP tool by default, the 404s a model should read included; mcp-nest's
 * own McpExceptionFilter shows every message, a database error included. This
 * one sits between: a 4xx thrown on purpose by a service passes, anything
 * else is logged here and reaches the model as a general message. An MCP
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
    this.logger.error('MCP tool failed', exception);
    return throwError(() => ({ status: 'error', message: GENERAL_TOOL_ERROR }));
  }
}

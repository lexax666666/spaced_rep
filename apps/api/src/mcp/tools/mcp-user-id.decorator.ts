import {
  createParamDecorator,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import type { McpContext } from '@rekog/mcp-nest';
import type { McpUser } from '../mcp-auth.middleware';

export function mcpUserIdFrom(context: ExecutionContext): string {
  const user = context.switchToRpc().getContext<McpContext>().getUser<McpUser>();
  if (!user?.sub) {
    throw new UnauthorizedException('Not signed in. Reconnect the Spaced Rep connector.');
  }
  return user.sub;
}

/**
 * The signed-in user's id in an MCP tool, as `@CurrentUser('sub')` is in a
 * REST route. The token check on /mcp put the user on the request.
 */
export const McpUserId = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => mcpUserIdFrom(context),
);

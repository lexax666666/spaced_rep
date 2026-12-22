import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { mcpUserIdFrom } from './mcp-user-id.decorator';

// What a tool call's context looks like to a parameter decorator.
const contextWithUser = (user: unknown): ExecutionContext =>
  ({
    switchToRpc: () => ({ getContext: () => ({ getUser: () => user }) }),
  }) as unknown as ExecutionContext;

describe('McpUserId', () => {
  it("should read the signed-in user's id", () => {
    expect(mcpUserIdFrom(contextWithUser({ sub: 'user-1' }))).toBe('user-1');
  });

  it('should refuse a call with no user', () => {
    expect(() => mcpUserIdFrom(contextWithUser(undefined))).toThrow(UnauthorizedException);
  });

  it('should refuse a user with no id', () => {
    expect(() => mcpUserIdFrom(contextWithUser({ scope: 'openid' }))).toThrow(
      'Not signed in. Reconnect the Spaced Rep connector.',
    );
  });
});

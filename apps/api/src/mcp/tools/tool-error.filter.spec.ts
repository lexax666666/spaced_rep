import {
  BadRequestException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ProtocolError, ProtocolErrorCode } from '@modelcontextprotocol/server';
import { firstValueFrom } from 'rxjs';
import {
  GENERAL_TOOL_ERROR,
  MAX_LOGGED_ERROR_LENGTH,
  ToolErrorFilter,
} from './tool-error.filter';

describe('ToolErrorFilter', () => {
  const filter = new ToolErrorFilter();
  let logged: ReturnType<typeof vi.spyOn>;

  // The filter answers with an observable that errors; this reads that error.
  const answerTo = (exception: unknown): Promise<unknown> =>
    firstValueFrom(filter.catch(exception)).catch((error: unknown) => error);

  beforeEach(() => {
    logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    logged.mockRestore();
  });

  it("should pass on a 404's message", async () => {
    expect(await answerTo(new NotFoundException('Deck not found'))).toEqual({
      status: 'error',
      message: 'Deck not found',
    });
    expect(logged).not.toHaveBeenCalled();
  });

  it("should pass on a 400's message", async () => {
    expect(await answerTo(new BadRequestException('name: must not be blank'))).toEqual({
      status: 'error',
      message: 'name: must not be blank',
    });
  });

  it('should hide and log a 500', async () => {
    const crash = new InternalServerErrorException('password authentication failed');
    expect(await answerTo(crash)).toEqual({ status: 'error', message: GENERAL_TOOL_ERROR });
    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining('MCP tool failed: InternalServerErrorException: password authentication failed'),
    );
  });

  it('should hide and log an error that is not an HTTP exception', async () => {
    const crash = new Error('connect ECONNREFUSED 10.0.0.5:5432');
    expect(await answerTo(crash)).toEqual({ status: 'error', message: GENERAL_TOOL_ERROR });
    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining('MCP tool failed: Error: connect ECONNREFUSED 10.0.0.5:5432'),
    );
  });

  it('should hide a thrown value that is not an error', async () => {
    expect(await answerTo('boom')).toEqual({ status: 'error', message: GENERAL_TOOL_ERROR });
    expect(logged).toHaveBeenCalledWith('MCP tool failed: boom');
  });

  it('should log the start of a very long error and the reason behind it, not all of it', async () => {
    // A failed query carries its values, which can be a step type's whole code.
    const crash = new Error(`Failed query: insert into step_type_versions ${'x'.repeat(300_000)}`, {
      cause: new Error('deadlock detected'),
    });

    await answerTo(crash);

    const [line] = logged.mock.calls[0] as [string];
    expect(line.length).toBeLessThan(MAX_LOGGED_ERROR_LENGTH + 500);
    expect(line).toContain('Failed query: insert into step_type_versions');
    expect(line).toMatch(/\(\d{6} characters in all\)/);
    expect(line).toContain('deadlock detected');
  });

  it('should pass an MCP protocol error on unchanged', async () => {
    const protocolError = new ProtocolError(ProtocolErrorCode.InvalidParams, 'Task not found');
    expect(await answerTo(protocolError)).toBe(protocolError);
    expect(logged).not.toHaveBeenCalled();
  });
});

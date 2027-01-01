import { main } from '../src/main';
import { bootstrap } from '../src/bootstrap';

jest.mock('../src/bootstrap', () => ({ bootstrap: jest.fn() }));

test('starts the server and shuts down once on a signal', async () => {
  let address: unknown = { port: 1234 };
  const close = jest.fn(async () => undefined);
  const listen = jest.fn(async () => undefined);
  (bootstrap as jest.Mock).mockResolvedValue({
    app: { listen, getHttpServer: () => ({ address: () => address }) },
    close,
  });
  const handlers: Record<string, () => Promise<void>> = {};
  const on = jest.spyOn(process, 'on').mockImplementation(((event: string, handler: () => Promise<void>) => {
    handlers[event] = handler;
    return process;
  }) as any);
  const exit = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as any);
  const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  try {
    await main();
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('port 1234'));
    await handlers.SIGINT();
    await handlers.SIGTERM();
    expect(close).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
    address = null;
    await main();
    expect(listen).toHaveBeenCalledTimes(2);
  } finally {
    on.mockRestore();
    exit.mockRestore();
    log.mockRestore();
  }
});

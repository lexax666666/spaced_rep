import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { setUpMcp } from './mcp/mcp.setup';

const DEFAULT_PORT = 4000;

async function bootstrap() {
  // Better Auth reads its own request bodies; setUpMcp adds the JSON parser
  // for every other route after mounting it.
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.enableShutdownHooks();
  await setUpMcp(app);
  // 0.0.0.0 so the port is reachable from outside the container.
  await app.listen(process.env.PORT ?? DEFAULT_PORT, '0.0.0.0');
}
void bootstrap();

import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { CardsModule } from '../cards/cards.module';
import { DRIZZLE_DB } from '../db/database.module';
import { DecksModule } from '../decks/decks.module';
import { StepTypesModule } from '../step-types/step-types.module';
import {
  BETTER_AUTH,
  createBetterAuth,
  resolveBetterAuthSecret,
} from './better-auth';
import { CardsViewResource } from './cards-view.resource';
import { DeckToolsController } from './deck-tools.controller';
import { allowsBetterAuthSignUp, resolvePublicUrl } from './public-url';
import { SignInPagesController } from './sign-in-pages.controller';

export const PUBLIC_URL = 'PUBLIC_URL';

/**
 * MCP over /mcp with sign-in through Better Auth (proof of concept). The
 * routes outside Nest (Better Auth's handler, the token check and the MCP
 * transport) are mounted by setUpMcp in mcp.setup.ts.
 */
@Module({
  imports: [DecksModule, CardsModule, StepTypesModule],
  providers: [
    {
      provide: PUBLIC_URL,
      useFactory: () => resolvePublicUrl(process.env),
    },
    {
      provide: BETTER_AUTH,
      inject: [DRIZZLE_DB, ConfigService, PUBLIC_URL],
      useFactory: (db: NodePgDatabase, config: ConfigService, publicUrl: string) =>
        createBetterAuth({
          db,
          publicUrl,
          secret: resolveBetterAuthSecret(
            config.get<string>('BETTER_AUTH_SECRET'),
            config.getOrThrow<string>('JWT_SECRET'),
          ),
          allowSignUp: allowsBetterAuthSignUp(process.env),
        }),
    },
  ],
  controllers: [DeckToolsController, CardsViewResource, SignInPagesController],
  exports: [BETTER_AUTH, PUBLIC_URL],
})
export class McpModule {}

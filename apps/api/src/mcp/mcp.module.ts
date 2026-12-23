import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { CardTemplatesModule } from '../card-templates/card-templates.module';
import { CardsModule } from '../cards/cards.module';
import { DRIZZLE_DB } from '../db/database.module';
import { DecksModule } from '../decks/decks.module';
import { ReviewsModule } from '../reviews/reviews.module';
import { StepTypesModule } from '../step-types/step-types.module';
import {
  BETTER_AUTH,
  createBetterAuth,
  resolveBetterAuthSecret,
} from './better-auth';
import { CardsPreviewResource } from './cards-preview.resource';
import { CardsViewResource } from './cards-view.resource';
import { allowsBetterAuthSignUp, resolvePublicUrl } from './public-url';
import { SignInPagesController } from './sign-in-pages.controller';
import { StepPreviewResource } from './step-preview.resource';
import { StudyViewResource } from './study-view.resource';
import { CardToolsController } from './tools/card-tools.controller';
import { DeckToolsController } from './tools/deck-tools.controller';
import { ReviewToolsController } from './tools/review-tools.controller';
import { StepTypeToolsController } from './tools/step-type-tools.controller';

export const PUBLIC_URL = 'PUBLIC_URL';

/**
 * MCP over /mcp with sign-in through Better Auth. The tools are in tools/,
 * one controller per area. The
 * routes outside Nest (Better Auth's handler, the token check and the MCP
 * transport) are mounted by setUpMcp in mcp.setup.ts.
 */
@Module({
  imports: [
    DecksModule,
    CardsModule,
    CardTemplatesModule,
    StepTypesModule,
    ReviewsModule,
  ],
  providers: [
    {
      provide: PUBLIC_URL,
      useFactory: () => resolvePublicUrl(process.env),
    },
    {
      provide: BETTER_AUTH,
      inject: [DRIZZLE_DB, ConfigService, PUBLIC_URL],
      useFactory: (
        db: NodePgDatabase,
        config: ConfigService,
        publicUrl: string,
      ) =>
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
  controllers: [
    DeckToolsController,
    CardToolsController,
    StepTypeToolsController,
    ReviewToolsController,
    CardsViewResource,
    CardsPreviewResource,
    StepPreviewResource,
    StudyViewResource,
    SignInPagesController,
  ],
  exports: [BETTER_AUTH, PUBLIC_URL],
})
export class McpModule {}

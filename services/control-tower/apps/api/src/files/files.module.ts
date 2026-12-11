import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { fileStoreRootFrom, LocalFileStore } from '@dss/server';

/** The project's git-ignored storage folder, seen from apps/api where the API runs. */
const DEVELOPMENT_ROOT = '../../storage/file-store';

/** One file store for the whole API, at FILE_STORE_ROOT (C-12, I-03). */
@Global()
@Module({
  providers: [
    {
      provide: LocalFileStore,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new LocalFileStore(
          fileStoreRootFrom(
            config.get<string>('FILE_STORE_ROOT'),
            config.get<string>('APP_ENV'),
            DEVELOPMENT_ROOT,
          ),
        ),
    },
  ],
  exports: [LocalFileStore],
})
export class FilesModule {}

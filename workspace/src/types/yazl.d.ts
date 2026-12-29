// Just the part of yazl (MIT, https://github.com/thejoshwolfe/yazl) that Sink uses.
declare module 'yazl' {
  import type { EventEmitter } from 'node:events';
  import type { Readable } from 'node:stream';

  interface EntryOptions {
    mtime?: Date;
    mode?: number;
    compress?: boolean;
    forceZip64Format?: boolean;
    size?: number;
  }

  class ZipFile extends EventEmitter {
    outputStream: Readable;
    addFile(realPath: string, metadataPath: string, options?: EntryOptions): void;
    addReadStream(readStream: Readable, metadataPath: string, options?: EntryOptions): void;
    addReadStreamLazy(
      metadataPath: string,
      options: EntryOptions,
      getReadStream: (cb: (err: Error | null, stream?: Readable) => void) => void,
    ): void;
    addBuffer(buffer: Buffer, metadataPath: string, options?: EntryOptions): void;
    addEmptyDirectory(metadataPath: string, options?: { mtime?: Date; mode?: number }): void;
    end(
      options?: { forceZip64Format?: boolean; comment?: string },
      cb?: (totalSize: number) => void,
    ): void;
  }

  const yazl: { ZipFile: typeof ZipFile };
  export default yazl;
  export { ZipFile };
}

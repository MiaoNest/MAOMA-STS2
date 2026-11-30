declare module 'lzma-purejs' {
  interface LzmaPureJs {
    compressFile(input: Uint8Array): Uint8Array
    decompressFile(input: Uint8Array): Uint8Array
  }

  const lzma: LzmaPureJs
  export = lzma
}

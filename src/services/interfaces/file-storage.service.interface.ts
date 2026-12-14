export interface IFileStorageService {
  saveFile(file: Express.Multer.File, fileHash?: string): Promise<string>;
  getFile(fileStorageId: string): Promise<Buffer>;
  deleteFile(fileStorageId: string): Promise<void>;
  getFilePath(fileStorageId: string): string;
  getFileSize(fileStorageId: string): number;
  calculateFileHash(filePath: string): Promise<string>;
  validateUniqueFilename(fileName: string): Promise<void>;
  saveMetadata(
    fileStorageId: string,
    metadata: any,
    fileHash?: string,
    originalFileName?: string,
    thumbnailMetadata?: any[],
  ): Promise<void>;
  loadMetadata(fileStorageId: string): Promise<any | null>;
  hasMetadata(fileStorageId: string): Promise<boolean>;
  getDeterministicId(fileHash: string, fileName: string): string;
  findDuplicateByOriginalFileName(originalFileName: string): Promise<{ fileStorageId: string; metadata: any } | null>;
  saveThumbnails(
    fileStorageId: string,
    thumbnails: Array<{ data?: string; format?: string; width?: number; height?: number }>,
  ): Promise<
    Array<{
      index: number;
      path: string;
      filename: string;
      width: number;
      height: number;
      format: string;
      size: number;
    }>
  >;
  getThumbnail(fileStorageId: string, index: number): Promise<Buffer | null>;
  listThumbnails(fileStorageId: string): Promise<string[]>;
}

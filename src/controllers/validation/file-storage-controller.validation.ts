import { z } from "zod";

const fileNamePathRule = z
  .string()
  .min(1, "fileName cannot be empty")
  .max(500, "fileName path too long (max 500 chars)")
  .regex(
    /^[\p{L}\p{N}_\-.()/\s]+$/u,
    "fileName contains invalid characters (allowed: letters, numbers, /, -, _, ., (, ), space)",
  )
  .refine((path) => !path.includes(".."), "fileName cannot contain parent directory references (..)")
  .refine((path) => !path.startsWith("/"), "fileName cannot start with /");

const virtualPathRule = z
  .string()
  .max(500, "path too long (max 500 chars)")
  .regex(
    /^[\p{L}\p{N}_\-.()/\s]*$/u,
    "path contains invalid characters (allowed: letters, numbers, /, -, _, ., (, ), space)",
  )
  .refine((path) => !path.includes(".."), "path cannot contain parent directory references (..)")
  .refine((path) => !path.startsWith("/"), "path cannot start with /")
  .refine((path) => !path.endsWith("/") || path === "", "path cannot end with / (except empty string for root)");

export const updateFileMetadataSchema = z
  .object({
    fileName: fileNamePathRule.optional(),
    path: virtualPathRule.optional(),
    metadata: z.record(z.any()).optional(),
  })
  .strict()
  .refine(
    (data) => data.fileName !== undefined || data.path !== undefined || data.metadata !== undefined,
    "At least one of fileName, path, or metadata must be provided",
  );

export const batchUpdateFileMetadataSchema = z
  .object({
    updates: z
      .array(
        z
          .object({
            fileStorageId: z.string().min(1, "fileStorageId is required"),
            fileName: fileNamePathRule.optional(),
            path: virtualPathRule.optional(),
            metadata: z.record(z.any()).optional(),
          })
          .refine(
            (data) => data.fileName !== undefined || data.path !== undefined || data.metadata !== undefined,
            "At least one of fileName, path, or metadata must be provided",
          ),
      )
      .min(1, "updates array cannot be empty")
      .max(100, "Maximum 100 files can be updated at once"),
  })
  .strict();

const directoryPathRule = virtualPathRule
  .refine((path) => path.length > 0, "path cannot be empty")
  .refine(
    (path) => !path.split("/").some((segment) => segment.trim().length === 0),
    "path cannot contain empty segments",
  );

export const createVirtualDirectorySchema = z.object({
  path: directoryPathRule,
});

export const renameVirtualDirectorySchema = z.object({
  from: directoryPathRule,
  to: directoryPathRule,
});

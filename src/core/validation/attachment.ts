import { z } from "zod";

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

export const ATTACHMENT_ENTITY_TYPES = ["purchases", "expenses"] as const;

export type AttachmentEntityType = (typeof ATTACHMENT_ENTITY_TYPES)[number];

const UUID_PATTERN = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";

export function isAllowedAttachmentMime(mime: string): boolean {
  return mime.startsWith("image/") || mime === "application/pdf";
}

export const attachmentUploadMetaSchema = z.object({
  businessId: z.string().uuid("معرّف غير صالح"),
  attachmentId: z.string().uuid("معرّف غير صالح"),
  entityId: z.string().uuid("معرّف غير صالح"),
  entityType: z
    .string()
    .refine(
      (value): value is AttachmentEntityType =>
        (ATTACHMENT_ENTITY_TYPES as readonly string[]).includes(value),
      "نوع كيان غير مدعوم"
    ),
  storagePath: z
    .string()
    .regex(
      new RegExp(`^${UUID_PATTERN}\\/(purchases|expenses)\\/${UUID_PATTERN}$`),
      "مسار التخزين غير صالح"
    ),
  mimeType: z.string().refine(isAllowedAttachmentMime, "نوع الملف غير مدعوم")
});

export type AttachmentUploadMeta = z.infer<typeof attachmentUploadMetaSchema>;

import { createHash } from "node:crypto";
import type { AttachmentId, AttachmentRef, SaveAttachmentInput } from "./types.js";

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

export class AttachmentStore {
  private readonly attachments = new Map<AttachmentId, AttachmentRef>();

  save(input: SaveAttachmentInput): AttachmentRef {
    if (input.name.trim().length === 0) {
      throw new Error("Attachment name is required");
    }
    if (input.data.byteLength > MAX_ATTACHMENT_BYTES) {
      throw new Error("Attachment exceeds the 10 MiB limit");
    }

    const digest = createHash("sha256").update(input.data).digest("hex");
    const id = `att_${digest.slice(0, 16)}`;
    const ref: AttachmentRef = {
      id,
      name: input.name,
      mediaType: input.mediaType,
      size: input.data.byteLength,
      digest,
    };

    this.attachments.set(id, ref);
    return ref;
  }

  get(id: AttachmentId): AttachmentRef | undefined {
    return this.attachments.get(id);
  }

  list(): AttachmentRef[] {
    return [...this.attachments.values()];
  }
}

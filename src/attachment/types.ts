export type AttachmentId = string;

export interface SaveAttachmentInput {
  readonly name: string;
  readonly mediaType: string;
  readonly data: Uint8Array;
}

export interface AttachmentRef {
  readonly id: AttachmentId;
  readonly name: string;
  readonly mediaType: string;
  readonly size: number;
  readonly digest: string;
}

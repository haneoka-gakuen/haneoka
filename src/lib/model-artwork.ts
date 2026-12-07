type Model = Record<string, unknown>;
export type ModelPreviewKind = "live2d" | "spine";

function imageSources(...values: unknown[]): string[] {
  return [...new Set(values.filter((value): value is string => typeof value === "string" && Boolean(value.trim())))];
}

export function modelPreviewImageSources(model: Model, kind: ModelPreviewKind): string[] {
  const preview = model.preview && typeof model.preview === "object" ? (model.preview as Model) : undefined;
  return kind === "live2d" ? imageSources(preview?.image, preview?.runtime) : imageSources(preview?.url);
}

export function modelPreviewSources(model: Model): string[] {
  return imageSources(...modelPreviewImageSources(model, "live2d"), model.thumbnailImage, model.faceImage);
}

export type ReviewDropPlan = { kind: "media"; paths: string[] } | { kind: "review"; review: string; media?: string } | { kind: "error"; message: string };

/** A review must have one unambiguous source. Validation still belongs to import. */
export function reviewDropPlan(paths: string[]): ReviewDropPlan {
  const isReview=(path:string)=>!/^https?:\/\//i.test(path)&&/\.json$/i.test(path);
  const files = paths.filter(Boolean), reviews = files.filter(isReview);
  if (!reviews.length) return { kind: "media", paths: files };
  const media = files.filter(path => !isReview(path));
  if (reviews.length !== 1 || media.length > 1) return { kind: "error", message: "Drop one review JSON, optionally with one video, to choose its target unambiguously." };
  return { kind: "review", review: reviews[0], ...(media.length ? { media: media[0] } : {}) };
}

/** Public author fields shared by canonical community comments. */
export interface CommunityCommentAuthor {
  authorName?: string | null;
  author?: { displayName?: string | null } | null;
}
export function communityCommentName(comment: CommunityCommentAuthor, fallback: string): string {
  return comment.author?.displayName || comment.authorName || fallback;
}

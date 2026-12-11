/**
 * Avatar URL derivation for serializers.
 *
 * The avatar pipeline links community_profile_avatar to the approved
 * community_attachment. Derive a relative URL from that link so clients reach
 * the same-origin avatar route, which revalidates by ETag. The copy stored in
 * `"user".image` can point to a different Haneoka hostname.
 *
 * `alias` is the joined `"user"` table alias of the person being described.
 * It is interpolated by this module's callers only — never from user input.
 */
export const avatarUrlSelect = (alias: string): string => `
  (SELECT '/api/v1/account/avatar/' || ${alias}.id
   FROM community_profile_avatar AS ${alias}_avatar_link
   JOIN community_attachment AS ${alias}_avatar_file
     ON ${alias}_avatar_file.id = ${alias}_avatar_link.attachment_id
   WHERE ${alias}_avatar_link.user_id = ${alias}.id
     AND ${alias}_avatar_file.purpose = 'avatar'
     AND ${alias}_avatar_file.status = 'ready'
     AND ${alias}_avatar_file.moderation_status = 'allow'
     AND ${alias}_avatar_file.deleted_at IS NULL
   LIMIT 1)`;

-- Complete D1 schema for a new empty database.
-- Existing databases are reconciled manually against an exported live schema.
PRAGMA foreign_keys = ON;

CREATE TABLE "user" (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  email TEXT NOT NULL UNIQUE CHECK (length(email) BETWEEN 3 AND 254),
  emailVerified INTEGER NOT NULL DEFAULT 0 CHECK (emailVerified IN (0, 1)),
  image TEXT CHECK (image IS NULL OR (length(image) <= 2048 AND image GLOB 'https://*')),
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE TABLE "session" (
  id TEXT PRIMARY KEY NOT NULL,
  expiresAt TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL,
  ipAddress TEXT,
  userAgent TEXT,
  userId TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE
);

CREATE INDEX session_userId_idx ON "session"(userId);

CREATE INDEX session_expiresAt_idx ON "session"(expiresAt);

CREATE TABLE account (
  id TEXT PRIMARY KEY NOT NULL,
  accountId TEXT NOT NULL,
  providerId TEXT NOT NULL,
  userId TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  accessToken TEXT,
  refreshToken TEXT,
  idToken TEXT,
  accessTokenExpiresAt TEXT,
  refreshTokenExpiresAt TEXT,
  scope TEXT,
  password TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL,
  UNIQUE(providerId, accountId)
);

CREATE INDEX account_userId_idx ON account(userId);

CREATE TABLE verification (
  id TEXT PRIMARY KEY NOT NULL,
  identifier TEXT NOT NULL,
  value TEXT NOT NULL,
  expiresAt TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE INDEX verification_identifier_idx ON verification(identifier);

CREATE INDEX verification_expiresAt_idx ON verification(expiresAt);

CREATE TABLE rateLimit (
  id TEXT PRIMARY KEY NOT NULL,
  key TEXT NOT NULL UNIQUE,
  count INTEGER NOT NULL CHECK (count >= 0),
  lastRequest INTEGER NOT NULL
);

CREATE INDEX rateLimit_lastRequest_idx ON rateLimit(lastRequest);

CREATE TABLE auth_email_delivery_guard (
  recipient_hash TEXT NOT NULL CHECK (length(recipient_hash) = 64),
  purpose TEXT NOT NULL CHECK (purpose IN ('account-change', 'password-reset', 'signup-verification')),
  window_started_at INTEGER NOT NULL,
  sent_count INTEGER NOT NULL CHECK (sent_count BETWEEN 1 AND 10),
  last_sent_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (recipient_hash, purpose),
  CHECK (last_sent_at >= window_started_at),
  CHECK (updated_at >= last_sent_at)
);

CREATE INDEX auth_email_delivery_guard_updated_idx
  ON auth_email_delivery_guard(updated_at);

-- Re-registering an unverified email requires the mailbox owner to choose the
-- final password. This durable gate outlives all stateless verification links;
-- an expired claim can be replaced without making an older link authoritative.
CREATE TABLE auth_signup_completion (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  required_at INTEGER NOT NULL CHECK (required_at >= 0),
  generation INTEGER NOT NULL DEFAULT 1 CHECK (generation BETWEEN 1 AND 9007199254740991),
  claim_token_hash TEXT CHECK (claim_token_hash IS NULL OR length(claim_token_hash) = 64),
  claim_token_expires_at INTEGER CHECK (claim_token_expires_at IS NULL OR claim_token_expires_at >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= required_at),
  CHECK (
    (claim_token_hash IS NULL AND claim_token_expires_at IS NULL)
    OR (claim_token_hash IS NOT NULL AND claim_token_expires_at IS NOT NULL)
  )
);

CREATE TRIGGER auth_signup_completion_requires_unverified_email
BEFORE INSERT ON auth_signup_completion
WHEN NOT EXISTS (
  SELECT 1 FROM "user" WHERE id = NEW.user_id AND emailVerified = 0
)
BEGIN
  SELECT RAISE(ABORT, 'signup completion requires an unverified email');
END;

CREATE TRIGGER auth_signup_completion_invariant_before_update
BEFORE UPDATE ON auth_signup_completion
WHEN NEW.user_id IS NOT OLD.user_id
  OR NEW.required_at IS NOT OLD.required_at
  OR NEW.generation NOT IN (OLD.generation, OLD.generation + 1)
  OR (
    NEW.generation = OLD.generation + 1
    AND (NEW.claim_token_hash IS NOT NULL OR NEW.claim_token_expires_at IS NOT NULL)
  )
  OR NEW.updated_at < OLD.updated_at
  OR NOT EXISTS (
    SELECT 1 FROM "user" WHERE id = NEW.user_id AND emailVerified = 0
  )
BEGIN
  SELECT RAISE(ABORT, 'signup completion identity is immutable and must remain unverified');
END;

-- Application code removes the matching completion row in the same D1 batch
-- immediately before the successful password-reset flow verifies the address.
-- This trigger closes the race between that flow and an older verification URL.
CREATE TRIGGER auth_signup_completion_blocks_email_verification
BEFORE UPDATE OF emailVerified ON "user"
WHEN OLD.emailVerified = 0
  AND NEW.emailVerified = 1
  AND EXISTS (
    SELECT 1 FROM auth_signup_completion WHERE user_id = NEW.id
  )
BEGIN
  SELECT RAISE(ABORT, 'final password setup is required before email verification');
END;

CREATE INDEX user_createdAt_idx ON "user"(createdAt);

-- Latest authenticated visit is private metadata; legacy users start without a row.
CREATE TABLE community_user_last_visit (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  visited_at INTEGER NOT NULL CHECK (visited_at >= 0),
  ip_address TEXT,
  ip_country_code TEXT,
  ip_region_code TEXT,
  ip_region_name TEXT,
  ip_details_json TEXT CHECK (ip_details_json IS NULL OR (json_valid(ip_details_json) AND json_type(ip_details_json) = 'object'))
);

-- Public numeric identities are deliberately separate from Better Auth's opaque
-- text identifiers. Every account uses the same positive sequence; permissions
-- are derived only from the separately audited profile role.
CREATE TABLE community_identity (
  uid INTEGER PRIMARY KEY AUTOINCREMENT CHECK (uid BETWEEN 1 AND 9007199254740991),
  user_id TEXT NOT NULL UNIQUE REFERENCES "user"(id) ON DELETE RESTRICT,
  created_at INTEGER NOT NULL CHECK (created_at >= 0)
);

CREATE TRIGGER community_identity_immutable_before_update
BEFORE UPDATE ON community_identity
BEGIN
  SELECT RAISE(ABORT, 'community identities are immutable');
END;

CREATE TRIGGER community_identity_immutable_before_delete
BEFORE DELETE ON community_identity
BEGIN
  SELECT RAISE(ABORT, 'community identities cannot be deleted');
END;

CREATE TABLE community_profile (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  handle TEXT COLLATE NOCASE UNIQUE CHECK (
    handle IS NULL
    OR (
      length(handle) BETWEEN 3 AND 32
      AND handle = lower(handle)
      AND handle NOT GLOB '*[^a-z0-9_-]*'
      AND substr(handle, 1, 1) GLOB '[a-z0-9]'
      AND substr(handle, -1, 1) GLOB '[a-z0-9]'
    )
  ),
  bio TEXT CHECK (bio IS NULL OR length(bio) <= 500),
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'moderator', 'admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleted')),
  display_name TEXT CHECK (display_name IS NULL OR length(display_name) BETWEEN 1 AND 80),
  pending_display_name TEXT
    CHECK (pending_display_name IS NULL OR length(pending_display_name) BETWEEN 1 AND 80),
  display_name_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (display_name_status IN ('pending', 'allow', 'block')),
  display_name_revision INTEGER NOT NULL DEFAULT 1 CHECK (display_name_revision >= 1),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  CHECK (updated_at >= created_at),
  CHECK (
    (status = 'deleted' AND deleted_at IS NOT NULL AND deleted_at >= created_at)
    OR (status <> 'deleted' AND deleted_at IS NULL)
  ),
  CHECK (
    (display_name_status = 'allow' AND display_name IS NOT NULL AND pending_display_name IS NULL)
    OR (display_name_status IN ('pending', 'block') AND pending_display_name IS NOT NULL)
  )
);

-- Numeric-only handles would collide with the public @UID mention namespace.
-- Existing databases may already contain one, so the migration safely
-- grandfathers stored values while preventing new ambiguous assignments.
CREATE TRIGGER community_profile_numeric_handle_before_insert
BEFORE INSERT ON community_profile
WHEN NEW.handle IS NOT NULL AND NEW.handle NOT GLOB '*[^0-9]*'
BEGIN
  SELECT RAISE(ABORT, 'numeric-only community handles are reserved for public UIDs');
END;

CREATE TRIGGER community_profile_numeric_handle_before_update
BEFORE UPDATE OF handle ON community_profile
WHEN NEW.handle IS NOT OLD.handle
  AND NEW.handle IS NOT NULL
  AND NEW.handle NOT GLOB '*[^0-9]*'
BEGIN
  SELECT RAISE(ABORT, 'numeric-only community handles are reserved for public UIDs');
END;

CREATE INDEX community_profile_display_name_moderation_idx
  ON community_profile(status, display_name_status, updated_at, user_id)
  WHERE deleted_at IS NULL AND pending_display_name IS NOT NULL;

CREATE TRIGGER community_profile_display_name_revision_before_update
BEFORE UPDATE OF display_name, pending_display_name, display_name_status, display_name_revision
ON community_profile
WHEN NEW.display_name_revision < OLD.display_name_revision
  OR (
    NEW.display_name_revision = OLD.display_name_revision
    AND (
      NEW.display_name IS NOT OLD.display_name
      OR NEW.pending_display_name IS NOT OLD.pending_display_name
    )
    AND NOT (
      OLD.display_name_status IN ('pending', 'block')
      AND OLD.pending_display_name IS NOT NULL
      AND NEW.display_name_status = 'allow'
      AND NEW.display_name = OLD.pending_display_name
      AND NEW.pending_display_name IS NULL
    )
  )
BEGIN
  SELECT RAISE(ABORT, 'display name revisions are immutable and monotonic');
END;

CREATE TABLE community_forum_group (
 id TEXT PRIMARY KEY NOT NULL,
 slug TEXT NOT NULL UNIQUE CHECK(length(slug) BETWEEN 1 AND 80),
 names_json TEXT NOT NULL CHECK(json_valid(names_json) AND json_type(names_json)='object'),
 sort_order INTEGER NOT NULL DEFAULT 0,
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL CHECK(updated_at>=created_at)
);
CREATE TABLE community_forum (
 id TEXT PRIMARY KEY NOT NULL,
 slug TEXT NOT NULL UNIQUE CHECK(length(slug) BETWEEN 1 AND 80),
 group_id TEXT REFERENCES community_forum_group(id) ON DELETE RESTRICT,
 names_json TEXT NOT NULL CHECK(json_valid(names_json) AND json_type(names_json)='object'),
 descriptions_json TEXT NOT NULL CHECK(json_valid(descriptions_json) AND json_type(descriptions_json)='object'),
 icon TEXT NOT NULL CHECK(length(icon) BETWEEN 1 AND 80),
 sort_order INTEGER NOT NULL DEFAULT 0,
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
 read_permission TEXT NOT NULL DEFAULT 'public' CHECK(read_permission IN ('public','member','verified','moderator','admin','none')),
 post_permission TEXT NOT NULL DEFAULT 'verified' CHECK(post_permission IN ('verified','moderator','admin','none')),
 reply_permission TEXT NOT NULL DEFAULT 'verified' CHECK(reply_permission IN ('verified','moderator','admin','none')),
 manage_permission TEXT NOT NULL DEFAULT 'admin' CHECK(manage_permission IN ('moderator','admin')),
 default_purpose TEXT CHECK(default_purpose IS NULL OR default_purpose IN ('general','stamp')),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL CHECK(updated_at>=created_at)
);
CREATE TABLE community_forum_slug_alias (
 slug TEXT PRIMARY KEY NOT NULL CHECK(length(slug) BETWEEN 1 AND 80),
 forum_id TEXT NOT NULL REFERENCES community_forum(id) ON DELETE RESTRICT,
 created_at INTEGER NOT NULL
);
CREATE INDEX community_forum_slug_alias_forum_idx ON community_forum_slug_alias(forum_id,slug);
CREATE UNIQUE INDEX community_forum_default_purpose_idx ON community_forum(default_purpose) WHERE default_purpose IS NOT NULL;
CREATE INDEX community_forum_sort_idx ON community_forum(sort_order,id);
CREATE TABLE community_tag_group (
 id TEXT PRIMARY KEY NOT NULL,
 slug TEXT NOT NULL UNIQUE CHECK(length(slug) BETWEEN 1 AND 80),
 names_json TEXT NOT NULL CHECK(json_valid(names_json) AND json_type(names_json)='object'),
 sort_order INTEGER NOT NULL DEFAULT 0,
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL CHECK(updated_at>=created_at)
);
INSERT INTO community_forum_group VALUES ('10000000-0000-4000-8000-000000000001','discussion','{"ja":"交流","en":"Discussion","zh-TW":"交流","zh-CN":"交流","ko":"이야기"}',10,1,0,0);
INSERT INTO community_forum_group VALUES ('10000000-0000-4000-8000-000000000002','creative','{"ja":"創作","en":"Creative","zh-TW":"創作","zh-CN":"创作","ko":"창작"}',20,1,0,0);
INSERT INTO community_forum_group VALUES ('10000000-0000-4000-8000-000000000003','support','{"ja":"ヘルプ・攻略","en":"Help & guides","zh-TW":"求助與攻略","zh-CN":"求助与攻略","ko":"도움말과 공략"}',30,1,0,0);
INSERT INTO community_forum_group VALUES ('10000000-0000-4000-8000-000000000004','announcements','{"ja":"お知らせ","en":"Announcements","zh-TW":"公告","zh-CN":"公告","ko":"공지"}',40,1,0,0);
INSERT INTO community_forum VALUES ('20000000-0000-4000-8000-000000000001','general','10000000-0000-4000-8000-000000000001','{"ja":"総合","en":"General","zh-TW":"綜合討論","zh-CN":"综合讨论","ko":"종합"}','{"ja":"この板の話題を投稿できます。","en":"Discuss this topic here.","zh-TW":"在此討論這個主題。","zh-CN":"在此讨论这个主题。","ko":"이 주제를 이야기하세요."}','forum',10,1,'public','verified','verified','admin','general',1,0,0);
INSERT INTO community_forum VALUES ('20000000-0000-4000-8000-000000000002','off-topic','10000000-0000-4000-8000-000000000001','{"ja":"雑談","en":"Off-topic","zh-TW":"閒聊","zh-CN":"闲聊","ko":"잡담"}','{"ja":"この板の話題を投稿できます。","en":"Discuss this topic here.","zh-TW":"在此討論這個主題。","zh-CN":"在此讨论这个主题。","ko":"이 주제를 이야기하세요."}','chat',20,1,'public','verified','verified','admin',NULL,1,0,0);
INSERT INTO community_forum VALUES ('20000000-0000-4000-8000-000000000003','gacha','10000000-0000-4000-8000-000000000001','{"ja":"ガチャ","en":"Gacha","zh-TW":"轉蛋","zh-CN":"扭蛋","ko":"가챠"}','{"ja":"この板の話題を投稿できます。","en":"Discuss this topic here.","zh-TW":"在此討論這個主題。","zh-CN":"在此讨论这个主题。","ko":"이 주제를 이야기하세요."}','casino',30,1,'public','verified','verified','admin',NULL,1,0,0);
INSERT INTO community_forum VALUES ('20000000-0000-4000-8000-000000000004','stamp','10000000-0000-4000-8000-000000000002','{"ja":"スタンプ","en":"Stamps","zh-TW":"表情貼圖","zh-CN":"表情贴图","ko":"스탬프"}','{"ja":"この板の話題を投稿できます。","en":"Discuss this topic here.","zh-TW":"在此討論這個主題。","zh-CN":"在此讨论这个主题。","ko":"이 주제를 이야기하세요."}','sentiment_satisfied',40,1,'public','verified','verified','admin','stamp',1,0,0);
INSERT INTO community_forum VALUES ('20000000-0000-4000-8000-000000000005','chart','10000000-0000-4000-8000-000000000002','{"ja":"譜面","en":"Charts","zh-TW":"譜面","zh-CN":"谱面","ko":"채보"}','{"ja":"この板の話題を投稿できます。","en":"Discuss this topic here.","zh-TW":"在此討論這個主題。","zh-CN":"在此讨论这个主题。","ko":"이 주제를 이야기하세요."}','music_note',50,1,'public','verified','verified','admin',NULL,1,0,0);
INSERT INTO community_forum VALUES ('20000000-0000-4000-8000-000000000006','story','10000000-0000-4000-8000-000000000002','{"ja":"ストーリー","en":"Stories","zh-TW":"劇情","zh-CN":"剧情","ko":"스토리"}','{"ja":"この板の話題を投稿できます。","en":"Discuss this topic here.","zh-TW":"在此討論這個主題。","zh-CN":"在此讨论这个主题。","ko":"이 주제를 이야기하세요."}','menu_book',60,1,'public','verified','verified','admin',NULL,1,0,0);
INSERT INTO community_forum VALUES ('20000000-0000-4000-8000-000000000007','feedback','10000000-0000-4000-8000-000000000003','{"ja":"フィードバック","en":"Feedback","zh-TW":"意見回饋","zh-CN":"意见反馈","ko":"피드백"}','{"ja":"この板の話題を投稿できます。","en":"Discuss this topic here.","zh-TW":"在此討論這個主題。","zh-CN":"在此讨论这个主题。","ko":"이 주제를 이야기하세요."}','feedback',70,1,'public','verified','verified','admin',NULL,1,0,0);
INSERT INTO community_forum VALUES ('20000000-0000-4000-8000-000000000008','bug-report','10000000-0000-4000-8000-000000000003','{"ja":"不具合報告","en":"Bug reports","zh-TW":"錯誤回報","zh-CN":"错误报告","ko":"오류 신고"}','{"ja":"この板の話題を投稿できます。","en":"Discuss this topic here.","zh-TW":"在此討論這個主題。","zh-CN":"在此讨论这个主题。","ko":"이 주제를 이야기하세요."}','bug_report',80,1,'public','verified','verified','admin',NULL,1,0,0);
INSERT INTO community_forum VALUES ('20000000-0000-4000-8000-000000000009','new-feature-request','10000000-0000-4000-8000-000000000003','{"ja":"機能リクエスト","en":"Feature requests","zh-TW":"功能建議","zh-CN":"功能建议","ko":"기능 요청"}','{"ja":"この板の話題を投稿できます。","en":"Discuss this topic here.","zh-TW":"在此討論這個主題。","zh-CN":"在此讨论这个主题。","ko":"이 주제를 이야기하세요."}','lightbulb',90,1,'public','verified','verified','admin',NULL,1,0,0);
INSERT INTO community_forum VALUES ('20000000-0000-4000-8000-000000000010','help','10000000-0000-4000-8000-000000000003','{"ja":"質問・相談","en":"Help","zh-TW":"求助","zh-CN":"求助","ko":"질문"}','{"ja":"この板の話題を投稿できます。","en":"Discuss this topic here.","zh-TW":"在此討論這個主題。","zh-CN":"在此讨论这个主题。","ko":"이 주제를 이야기하세요."}','help',100,1,'public','verified','verified','admin',NULL,1,0,0);
INSERT INTO community_forum VALUES ('20000000-0000-4000-8000-000000000011','team-building','10000000-0000-4000-8000-000000000003','{"ja":"編成","en":"Team building","zh-TW":"配隊","zh-CN":"配队","ko":"팀 편성"}','{"ja":"この板の話題を投稿できます。","en":"Discuss this topic here.","zh-TW":"在此討論這個主題。","zh-CN":"在此讨论这个主题。","ko":"이 주제를 이야기하세요."}','groups',110,1,'public','verified','verified','admin',NULL,1,0,0);
INSERT INTO community_forum VALUES ('20000000-0000-4000-8000-000000000012','guides','10000000-0000-4000-8000-000000000003','{"ja":"攻略","en":"Guides","zh-TW":"攻略","zh-CN":"攻略","ko":"공략"}','{"ja":"この板の話題を投稿できます。","en":"Discuss this topic here.","zh-TW":"在此討論這個主題。","zh-CN":"在此讨论这个主题。","ko":"이 주제를 이야기하세요."}','school',120,1,'public','verified','verified','admin',NULL,1,0,0);
INSERT INTO community_forum VALUES ('20000000-0000-4000-8000-000000000013','admin-announcements','10000000-0000-4000-8000-000000000004','{"ja":"運営からのお知らせ","en":"Site announcements","zh-TW":"站務公告","zh-CN":"站务公告","ko":"운영 공지"}','{"ja":"この板の話題を投稿できます。","en":"Discuss this topic here.","zh-TW":"在此討論這個主題。","zh-CN":"在此讨论这个主题。","ko":"이 주제를 이야기하세요."}','campaign',130,1,'public','admin','admin','admin',NULL,1,0,0);

CREATE TABLE community_post (
  id TEXT PRIMARY KEY NOT NULL,
  author_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'hidden')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  comment_count INTEGER NOT NULL DEFAULT 0 CHECK (comment_count >= 0),
  like_count INTEGER NOT NULL DEFAULT 0 CHECK (like_count >= 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  visibility TEXT NOT NULL DEFAULT 'public'
    CHECK (visibility IN ('public', 'protected', 'private')),
  pinned_at INTEGER,
  archived_at INTEGER,
  moderation_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (moderation_status IN ('pending', 'allow', 'review', 'block')),
  moderation_revision INTEGER NOT NULL DEFAULT 1 CHECK (moderation_revision >= 1),
  published_at INTEGER,
  bookmark_count INTEGER NOT NULL DEFAULT 0 CHECK (bookmark_count >= 0),
  deleted_by_user_id TEXT REFERENCES "user"(id) ON DELETE RESTRICT,
  delete_reason_code TEXT CHECK (delete_reason_code IS NULL OR length(delete_reason_code) BETWEEN 1 AND 80),
  comments_locked_at INTEGER,
  comments_locked_by_user_id TEXT REFERENCES "user"(id) ON DELETE RESTRICT,
  ip_country_code TEXT CHECK (
    ip_country_code IS NULL OR (length(ip_country_code) = 2 AND ip_country_code = upper(ip_country_code))
  ),
  ip_region_code TEXT CHECK (ip_region_code IS NULL OR length(ip_region_code) BETWEEN 1 AND 32),
  ip_region_name TEXT CHECK (ip_region_name IS NULL OR length(ip_region_name) <= 120),
  ip_address TEXT CHECK (ip_address IS NULL OR length(ip_address) BETWEEN 3 AND 45),
  user_agent TEXT CHECK (user_agent IS NULL OR length(user_agent) BETWEEN 1 AND 1024),
  browser_family TEXT CHECK (
    browser_family IS NULL OR browser_family IN (
      'arc', 'bot', 'brave', 'chrome', 'chromium', 'duckduckgo', 'edge', 'electron',
      'firefox', 'floorp', 'helium', 'internet_explorer', 'librewolf', 'opera', 'opera_gx',
      'other', 'safari', 'samsung_internet', 'tor', 'unknown', 'vivaldi', 'webview', 'yandex', 'zen'
    )
  ),
  os_family TEXT CHECK (
    os_family IS NULL OR os_family IN (
      'alpine_linux', 'android', 'arch_linux', 'blackberry', 'centos', 'chromeos', 'debian',
      'elementary', 'fedora', 'freebsd', 'fuchsia', 'gentoo', 'grapheneos', 'haiku', 'harmonyos',
      'ios', 'kaios', 'kali_linux', 'lineageos', 'linux', 'linux_mint', 'macos', 'manjaro',
      'netbsd', 'openbsd', 'opensuse', 'other', 'sailfish', 'ubuntu', 'unknown', 'wear_os', 'windows'
    )
  ),
  forum_id TEXT REFERENCES community_forum(id) ON DELETE RESTRICT
);

CREATE INDEX community_post_feed_idx
  ON community_post(status, deleted_at, created_at DESC, id DESC);

CREATE INDEX community_post_forum_feed_idx ON community_post(forum_id,status,deleted_at,created_at DESC,id DESC);

CREATE INDEX community_post_author_idx
  ON community_post(author_id, created_at DESC);

CREATE TABLE community_comment (
  id TEXT PRIMARY KEY NOT NULL,
  post_id TEXT NOT NULL REFERENCES community_post(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  parent_id TEXT REFERENCES community_comment(id) ON DELETE SET NULL,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 5000),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  moderation_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (moderation_status IN ('pending', 'allow', 'review', 'block')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  moderation_revision INTEGER NOT NULL DEFAULT 1 CHECK (moderation_revision >= 1),
  like_count INTEGER NOT NULL DEFAULT 0 CHECK (like_count >= 0),
  deleted_by_user_id TEXT REFERENCES "user"(id) ON DELETE RESTRICT,
  delete_reason_code TEXT CHECK (delete_reason_code IS NULL OR length(delete_reason_code) BETWEEN 1 AND 80),
  ip_country_code TEXT CHECK (
    ip_country_code IS NULL OR (length(ip_country_code) = 2 AND ip_country_code = upper(ip_country_code))
  ),
  ip_region_code TEXT CHECK (ip_region_code IS NULL OR length(ip_region_code) BETWEEN 1 AND 32),
  ip_region_name TEXT CHECK (ip_region_name IS NULL OR length(ip_region_name) <= 120),
  ip_address TEXT CHECK (ip_address IS NULL OR length(ip_address) BETWEEN 3 AND 45),
  user_agent TEXT CHECK (user_agent IS NULL OR length(user_agent) BETWEEN 1 AND 1024),
  browser_family TEXT CHECK (
    browser_family IS NULL OR browser_family IN (
      'arc', 'bot', 'brave', 'chrome', 'chromium', 'duckduckgo', 'edge', 'electron',
      'firefox', 'floorp', 'helium', 'internet_explorer', 'librewolf', 'opera', 'opera_gx',
      'other', 'safari', 'samsung_internet', 'tor', 'unknown', 'vivaldi', 'webview', 'yandex', 'zen'
    )
  ),
  os_family TEXT CHECK (
    os_family IS NULL OR os_family IN (
      'alpine_linux', 'android', 'arch_linux', 'blackberry', 'centos', 'chromeos', 'debian',
      'elementary', 'fedora', 'freebsd', 'fuchsia', 'gentoo', 'grapheneos', 'haiku', 'harmonyos',
      'ios', 'kaios', 'kali_linux', 'lineageos', 'linux', 'linux_mint', 'macos', 'manjaro',
      'netbsd', 'openbsd', 'opensuse', 'other', 'sailfish', 'ubuntu', 'unknown', 'wear_os', 'windows'
    )
  ),
  hidden_at INTEGER,
  hidden_by_user_id TEXT REFERENCES "user"(id) ON DELETE RESTRICT,
  floor_number INTEGER CHECK(floor_number IS NULL OR floor_number BETWEEN 1 AND 9007199254740991)
);

CREATE INDEX community_comment_post_idx
  ON community_comment(post_id, deleted_at, created_at, id);

CREATE INDEX community_comment_author_idx
  ON community_comment(author_id, created_at DESC);

CREATE INDEX community_comment_parent_idx
  ON community_comment(parent_id);

CREATE TABLE community_post_revision (
  post_id TEXT NOT NULL REFERENCES community_post(id) ON DELETE RESTRICT,
  revision_number INTEGER NOT NULL CHECK (revision_number >= 1),
  editor_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'protected', 'private')),
  edit_reason TEXT CHECK (edit_reason IS NULL OR length(edit_reason) <= 500),
  source_kind TEXT NOT NULL
    CHECK (source_kind IN ('create', 'edit', 'migration_snapshot', 'restore_snapshot')),
  ip_country_code TEXT CHECK (
    ip_country_code IS NULL OR (length(ip_country_code) = 2 AND ip_country_code = upper(ip_country_code))
  ),
  ip_region_code TEXT CHECK (ip_region_code IS NULL OR length(ip_region_code) BETWEEN 1 AND 32),
  ip_region_name TEXT CHECK (ip_region_name IS NULL OR length(ip_region_name) <= 120),
  ip_address TEXT CHECK (ip_address IS NULL OR length(ip_address) BETWEEN 3 AND 45),
  user_agent TEXT CHECK (user_agent IS NULL OR length(user_agent) BETWEEN 1 AND 1024),
  browser_family TEXT CHECK (
    browser_family IS NULL OR browser_family IN (
      'arc', 'bot', 'brave', 'chrome', 'chromium', 'duckduckgo', 'edge', 'electron',
      'firefox', 'floorp', 'helium', 'internet_explorer', 'librewolf', 'opera', 'opera_gx',
      'other', 'safari', 'samsung_internet', 'tor', 'unknown', 'vivaldi', 'webview', 'yandex', 'zen'
    )
  ),
  os_family TEXT CHECK (
    os_family IS NULL OR os_family IN (
      'alpine_linux', 'android', 'arch_linux', 'blackberry', 'centos', 'chromeos', 'debian',
      'elementary', 'fedora', 'freebsd', 'fuchsia', 'gentoo', 'grapheneos', 'haiku', 'harmonyos',
      'ios', 'kaios', 'kali_linux', 'lineageos', 'linux', 'linux_mint', 'macos', 'manjaro',
      'netbsd', 'openbsd', 'opensuse', 'other', 'sailfish', 'ubuntu', 'unknown', 'wear_os', 'windows'
    )
  ),
  created_at INTEGER NOT NULL,
  ip_details_json TEXT CHECK (
    ip_details_json IS NULL OR (json_valid(ip_details_json) AND json_type(ip_details_json) = 'object')
  ),
  PRIMARY KEY (post_id, revision_number)
);

CREATE INDEX community_post_revision_editor_idx
  ON community_post_revision(editor_user_id, created_at DESC, post_id, revision_number DESC);

CREATE TABLE community_post_state_event (
  id TEXT PRIMARY KEY NOT NULL,
  post_id TEXT NOT NULL REFERENCES community_post(id) ON DELETE RESTRICT,
  actor_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  event_kind TEXT NOT NULL CHECK (
    event_kind IN (
      'deleted', 'restored', 'hidden', 'unhidden', 'locked', 'unlocked',
      'pinned', 'unpinned', 'archived', 'unarchived'
    )
  ),
  revision_number INTEGER,
  reason_code TEXT CHECK (reason_code IS NULL OR length(reason_code) BETWEEN 1 AND 80),
  ip_country_code TEXT CHECK (
    ip_country_code IS NULL OR (length(ip_country_code) = 2 AND ip_country_code = upper(ip_country_code))
  ),
  ip_region_code TEXT CHECK (ip_region_code IS NULL OR length(ip_region_code) BETWEEN 1 AND 32),
  ip_region_name TEXT CHECK (ip_region_name IS NULL OR length(ip_region_name) <= 120),
  ip_address TEXT CHECK (ip_address IS NULL OR length(ip_address) BETWEEN 3 AND 45),
  created_at INTEGER NOT NULL,
  ip_details_json TEXT CHECK (
    ip_details_json IS NULL OR (json_valid(ip_details_json) AND json_type(ip_details_json) = 'object')
  ),
  FOREIGN KEY (post_id, revision_number)
    REFERENCES community_post_revision(post_id, revision_number) ON DELETE RESTRICT
);

CREATE INDEX community_post_state_event_history_idx
  ON community_post_state_event(post_id, created_at DESC, id DESC);

CREATE TABLE community_comment_revision (
  comment_id TEXT NOT NULL REFERENCES community_comment(id) ON DELETE RESTRICT,
  revision_number INTEGER NOT NULL CHECK (revision_number >= 1),
  editor_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 5000),
  edit_reason TEXT CHECK (edit_reason IS NULL OR length(edit_reason) <= 500),
  source_kind TEXT NOT NULL
    CHECK (source_kind IN ('create', 'edit', 'migration_snapshot', 'restore_snapshot')),
  ip_country_code TEXT CHECK (
    ip_country_code IS NULL OR (length(ip_country_code) = 2 AND ip_country_code = upper(ip_country_code))
  ),
  ip_region_code TEXT CHECK (ip_region_code IS NULL OR length(ip_region_code) BETWEEN 1 AND 32),
  ip_region_name TEXT CHECK (ip_region_name IS NULL OR length(ip_region_name) <= 120),
  ip_address TEXT CHECK (ip_address IS NULL OR length(ip_address) BETWEEN 3 AND 45),
  user_agent TEXT CHECK (user_agent IS NULL OR length(user_agent) BETWEEN 1 AND 1024),
  browser_family TEXT CHECK (
    browser_family IS NULL OR browser_family IN (
      'arc', 'bot', 'brave', 'chrome', 'chromium', 'duckduckgo', 'edge', 'electron',
      'firefox', 'floorp', 'helium', 'internet_explorer', 'librewolf', 'opera', 'opera_gx',
      'other', 'safari', 'samsung_internet', 'tor', 'unknown', 'vivaldi', 'webview', 'yandex', 'zen'
    )
  ),
  os_family TEXT CHECK (
    os_family IS NULL OR os_family IN (
      'alpine_linux', 'android', 'arch_linux', 'blackberry', 'centos', 'chromeos', 'debian',
      'elementary', 'fedora', 'freebsd', 'fuchsia', 'gentoo', 'grapheneos', 'haiku', 'harmonyos',
      'ios', 'kaios', 'kali_linux', 'lineageos', 'linux', 'linux_mint', 'macos', 'manjaro',
      'netbsd', 'openbsd', 'opensuse', 'other', 'sailfish', 'ubuntu', 'unknown', 'wear_os', 'windows'
    )
  ),
  created_at INTEGER NOT NULL,
  ip_details_json TEXT CHECK (
    ip_details_json IS NULL OR (json_valid(ip_details_json) AND json_type(ip_details_json) = 'object')
  ),
  PRIMARY KEY (comment_id, revision_number)
);

CREATE INDEX community_comment_revision_editor_idx
  ON community_comment_revision(editor_user_id, created_at DESC, comment_id, revision_number DESC);

CREATE TABLE community_comment_state_event (
  id TEXT PRIMARY KEY NOT NULL,
  comment_id TEXT NOT NULL REFERENCES community_comment(id) ON DELETE RESTRICT,
  actor_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  event_kind TEXT NOT NULL CHECK (event_kind IN ('deleted', 'restored', 'hidden', 'unhidden')),
  revision_number INTEGER,
  reason_code TEXT CHECK (reason_code IS NULL OR length(reason_code) BETWEEN 1 AND 80),
  ip_country_code TEXT CHECK (
    ip_country_code IS NULL OR (length(ip_country_code) = 2 AND ip_country_code = upper(ip_country_code))
  ),
  ip_region_code TEXT CHECK (ip_region_code IS NULL OR length(ip_region_code) BETWEEN 1 AND 32),
  ip_region_name TEXT CHECK (ip_region_name IS NULL OR length(ip_region_name) <= 120),
  ip_address TEXT CHECK (ip_address IS NULL OR length(ip_address) BETWEEN 3 AND 45),
  created_at INTEGER NOT NULL,
  ip_details_json TEXT CHECK (
    ip_details_json IS NULL OR (json_valid(ip_details_json) AND json_type(ip_details_json) = 'object')
  ),
  FOREIGN KEY (comment_id, revision_number)
    REFERENCES community_comment_revision(comment_id, revision_number) ON DELETE RESTRICT
);

CREATE INDEX community_comment_state_event_history_idx
  ON community_comment_state_event(comment_id, created_at DESC, id DESC);

CREATE TABLE community_reaction (
  post_id TEXT NOT NULL REFERENCES community_post(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind = 'like'),
  created_at INTEGER NOT NULL,
  activation_id TEXT CHECK (activation_id IS NULL OR length(activation_id) = 36),
  PRIMARY KEY (post_id, user_id, kind)
);

CREATE INDEX community_reaction_user_idx
  ON community_reaction(user_id, created_at DESC);

CREATE TABLE community_comment_reaction (
  comment_id TEXT NOT NULL REFERENCES community_comment(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind = 'like'),
  created_at INTEGER NOT NULL,
  activation_id TEXT NOT NULL CHECK (length(activation_id) = 36),
  PRIMARY KEY (comment_id, user_id, kind)
);

CREATE INDEX community_comment_reaction_user_idx
  ON community_comment_reaction(user_id, created_at DESC, comment_id);

CREATE TABLE user_preference (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  locale TEXT CHECK (locale IS NULL OR locale IN ('ja', 'en', 'zh-TW', 'zh-CN', 'ko')),
  release_server TEXT CHECK (release_server IS NULL OR length(release_server) BETWEEN 1 AND 32),
  settings_json TEXT CHECK (settings_json IS NULL OR json_valid(settings_json)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at INTEGER NOT NULL
);

CREATE TABLE account_team_inventory (
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  server TEXT NOT NULL REFERENCES resource_server(slug) ON DELETE CASCADE,
  inventory_json TEXT NOT NULL CHECK (
    json_valid(inventory_json)
    AND json_type(inventory_json) = 'object'
    AND length(CAST(inventory_json AS BLOB)) <= 1048576
  ),
  revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  PRIMARY KEY (user_id, server)
);

CREATE TRIGGER account_team_inventory_after_profile_delete
AFTER UPDATE OF status ON community_profile
WHEN NEW.status = 'deleted'
BEGIN
  DELETE FROM account_team_inventory WHERE user_id = NEW.user_id;
END;

CREATE TABLE account_team_workspace (
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  server TEXT NOT NULL REFERENCES resource_server(slug) ON DELETE CASCADE,
  workspace_json TEXT NOT NULL CHECK (
    json_valid(workspace_json)
    AND json_type(workspace_json) = 'object'
    AND COALESCE(json_extract(workspace_json, '$.schema'), '') = 'haneoka-team-workspace-v1'
    AND length(CAST(workspace_json AS BLOB)) <= 1048576
  ),
  revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  PRIMARY KEY (user_id, server)
);

CREATE TRIGGER account_team_workspace_after_profile_delete
AFTER UPDATE OF status ON community_profile
WHEN NEW.status = 'deleted'
BEGIN
  DELETE FROM account_team_workspace WHERE user_id = NEW.user_id;
END;

CREATE TABLE account_team_box (
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  server TEXT NOT NULL REFERENCES resource_server(slug) ON DELETE CASCADE,
  box_json TEXT NOT NULL CHECK (
    json_valid(box_json)
    AND json_type(box_json) = 'object'
    AND COALESCE(json_extract(box_json, '$.schema'), '') = 'haneoka-team-box-v1'
    AND length(CAST(box_json AS BLOB)) <= 1048576
  ),
  revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  PRIMARY KEY (user_id, server)
);

CREATE TRIGGER account_team_box_after_profile_delete
AFTER UPDATE OF status ON community_profile
WHEN NEW.status = 'deleted'
BEGIN
  DELETE FROM account_team_box WHERE user_id = NEW.user_id;
END;

CREATE TRIGGER community_profile_after_user_insert
AFTER INSERT ON "user"
BEGIN
  INSERT INTO community_identity (user_id, created_at)
  SELECT
    NEW.id,
    CASE
      WHEN typeof(NEW.createdAt) IN ('integer', 'real') THEN NEW.createdAt
      ELSE CAST(unixepoch(NEW.createdAt) * 1000 AS INTEGER)
    END
  WHERE NEW.emailVerified = 1;

  INSERT OR IGNORE INTO community_profile
    (user_id, pending_display_name, display_name_status, display_name_revision, created_at, updated_at)
  VALUES (
    NEW.id,
    NEW.name,
    'pending',
    1,
    CASE
      WHEN typeof(NEW.createdAt) IN ('integer', 'real') THEN NEW.createdAt
      ELSE CAST(unixepoch(NEW.createdAt) * 1000 AS INTEGER)
    END,
    CASE
      WHEN typeof(NEW.updatedAt) IN ('integer', 'real') THEN NEW.updatedAt
      ELSE CAST(unixepoch(NEW.updatedAt) * 1000 AS INTEGER)
    END
  );
END;

CREATE TRIGGER community_identity_after_email_verification
AFTER UPDATE OF emailVerified ON "user"
WHEN OLD.emailVerified = 0
  AND NEW.emailVerified = 1
  AND NOT EXISTS (SELECT 1 FROM community_identity WHERE user_id = NEW.id)
BEGIN
  INSERT OR IGNORE INTO community_identity (user_id, created_at)
  VALUES (
    NEW.id,
    CASE
      WHEN typeof(NEW.updatedAt) IN ('integer', 'real') THEN NEW.updatedAt
      ELSE CAST(unixepoch(NEW.updatedAt) * 1000 AS INTEGER)
    END
  );
END;

CREATE TRIGGER community_user_deleted_profile_before_delete
BEFORE DELETE ON "user"
WHEN EXISTS (
  SELECT 1 FROM community_profile
  WHERE user_id = OLD.id AND status = 'deleted' AND deleted_at IS NOT NULL
)
BEGIN
  SELECT RAISE(ABORT, 'soft-deleted users cannot be physically deleted');
END;

CREATE TRIGGER community_comment_parent_before_insert
BEFORE INSERT ON community_comment
WHEN NEW.parent_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM community_comment AS parent
    WHERE parent.id = NEW.parent_id
      AND parent.post_id = NEW.post_id
      AND parent.deleted_at IS NULL
  )
BEGIN
  SELECT RAISE(ABORT, 'parent comment must be visible and belong to the same post');
END;

CREATE TRIGGER community_comment_parent_before_update
BEFORE UPDATE OF parent_id, post_id ON community_comment
WHEN NEW.parent_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM community_comment AS parent
    WHERE parent.id = NEW.parent_id
      AND parent.post_id = NEW.post_id
      AND parent.deleted_at IS NULL
  )
BEGIN
  SELECT RAISE(ABORT, 'parent comment must be visible and belong to the same post');
END;

CREATE TRIGGER community_comment_post_immutable
BEFORE UPDATE OF post_id ON community_comment
WHEN NEW.post_id <> OLD.post_id
BEGIN
  SELECT RAISE(ABORT, 'comment post_id is immutable');
END;

CREATE TRIGGER community_reaction_post_immutable
BEFORE UPDATE OF post_id ON community_reaction
WHEN NEW.post_id <> OLD.post_id
BEGIN
  SELECT RAISE(ABORT, 'reaction post_id is immutable');
END;

CREATE TRIGGER community_reaction_after_insert
AFTER INSERT ON community_reaction
WHEN NEW.kind = 'like'
BEGIN
  UPDATE community_post SET like_count = like_count + 1 WHERE id = NEW.post_id;
END;

CREATE TRIGGER community_reaction_after_delete
AFTER DELETE ON community_reaction
WHEN OLD.kind = 'like'
BEGIN
  UPDATE community_post SET like_count = max(0, like_count - 1) WHERE id = OLD.post_id;
END;

CREATE INDEX community_post_feed_v2_idx
  ON community_post(status, deleted_at, archived_at, visibility, created_at DESC, id DESC);

CREATE INDEX community_post_author_state_idx
  ON community_post(author_id, archived_at, created_at DESC, id DESC);

CREATE TABLE community_user_follow (
  follower_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  followed_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  notify_level TEXT NOT NULL DEFAULT 'normal' CHECK (notify_level IN ('none', 'normal', 'all')),
  created_at INTEGER NOT NULL,
  activation_id TEXT NOT NULL CHECK (length(activation_id) = 36),
  PRIMARY KEY (follower_user_id, followed_user_id),
  CHECK (follower_user_id <> followed_user_id)
);

CREATE INDEX community_user_follow_followed_idx
  ON community_user_follow(followed_user_id, created_at DESC, follower_user_id);

CREATE INDEX community_user_follow_follower_time_idx
  ON community_user_follow(follower_user_id, created_at DESC, followed_user_id);

CREATE TABLE community_user_block (
  blocker_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  blocked_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (blocker_user_id, blocked_user_id),
  CHECK (blocker_user_id <> blocked_user_id)
);

CREATE INDEX community_user_block_blocked_idx
  ON community_user_block(blocked_user_id, created_at DESC, blocker_user_id);

CREATE TABLE community_user_mute (
  muter_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  muted_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (muter_user_id, muted_user_id),
  CHECK (muter_user_id <> muted_user_id)
);

CREATE INDEX community_user_mute_muted_idx
  ON community_user_mute(muted_user_id, muter_user_id);

CREATE TABLE community_tag (
  id TEXT PRIMARY KEY NOT NULL,
  normalized_name TEXT COLLATE NOCASE NOT NULL UNIQUE CHECK (
    length(normalized_name) BETWEEN 1 AND 32 AND instr(normalized_name, '#') = 0
  ),
  display_name TEXT NOT NULL CHECK (
    length(display_name) BETWEEN 1 AND 32 AND instr(display_name, '#') = 0
  ),
  description TEXT CHECK (description IS NULL OR length(description) <= 500),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'hidden', 'merged')),
  canonical_tag_id TEXT REFERENCES community_tag(id) ON DELETE RESTRICT,
  created_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  group_id TEXT REFERENCES community_tag_group(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  CHECK (updated_at >= created_at),
  CHECK (
    (status = 'merged' AND canonical_tag_id IS NOT NULL AND canonical_tag_id <> id)
    OR (status <> 'merged' AND canonical_tag_id IS NULL)
  )
);

CREATE INDEX community_tag_status_name_idx
  ON community_tag(status, normalized_name, id);

CREATE TABLE community_tag_alias (
  alias_normalized_name TEXT COLLATE NOCASE PRIMARY KEY NOT NULL CHECK (
    length(alias_normalized_name) BETWEEN 1 AND 32 AND instr(alias_normalized_name, '#') = 0
  ),
  tag_id TEXT NOT NULL REFERENCES community_tag(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);

CREATE INDEX community_tag_alias_tag_idx
  ON community_tag_alias(tag_id, alias_normalized_name);

CREATE TABLE community_post_tag (
  post_id TEXT NOT NULL REFERENCES community_post(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES community_tag(id) ON DELETE RESTRICT,
  added_by_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 9),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, tag_id),
  UNIQUE(post_id, position)
);

CREATE INDEX community_post_tag_lookup_idx
  ON community_post_tag(tag_id, post_id);

CREATE TABLE community_tag_preference (
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES community_tag(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('follow', 'mute')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, tag_id)
);

CREATE INDEX community_tag_preference_tag_idx
  ON community_tag_preference(tag_id, kind, created_at DESC, user_id);

CREATE TABLE community_post_revision_tag (
  post_id TEXT NOT NULL,
  revision_number INTEGER NOT NULL,
  tag_id TEXT NOT NULL REFERENCES community_tag(id) ON DELETE RESTRICT,
  normalized_name TEXT COLLATE NOCASE NOT NULL CHECK (
    length(normalized_name) BETWEEN 1 AND 32 AND instr(normalized_name, '#') = 0
  ),
  display_name TEXT NOT NULL CHECK (
    length(display_name) BETWEEN 1 AND 32 AND instr(display_name, '#') = 0
  ),
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 9),
  PRIMARY KEY (post_id, revision_number, tag_id),
  UNIQUE(post_id, revision_number, position),
  FOREIGN KEY (post_id, revision_number)
    REFERENCES community_post_revision(post_id, revision_number) ON DELETE RESTRICT
);

CREATE INDEX community_post_revision_tag_lookup_idx
  ON community_post_revision_tag(tag_id, post_id, revision_number DESC);

CREATE TABLE community_bookmark (
  post_id TEXT NOT NULL REFERENCES community_post(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, post_id)
);

CREATE INDEX community_bookmark_post_idx
  ON community_bookmark(post_id, user_id);

CREATE INDEX community_bookmark_user_time_idx
  ON community_bookmark(user_id, created_at DESC, post_id);

CREATE TABLE community_post_rank (
  post_id TEXT PRIMARY KEY NOT NULL REFERENCES community_post(id) ON DELETE CASCADE,
  base_score REAL NOT NULL,
  algorithm_version TEXT NOT NULL CHECK (length(algorithm_version) BETWEEN 1 AND 80),
  calculated_at INTEGER NOT NULL
);

CREATE INDEX community_post_rank_score_idx
  ON community_post_rank(base_score DESC, calculated_at DESC, post_id DESC);

CREATE TABLE community_feed_impression (
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  post_id TEXT NOT NULL REFERENCES community_post(id) ON DELETE CASCADE,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  seen_count INTEGER NOT NULL DEFAULT 1 CHECK (seen_count >= 1),
  PRIMARY KEY (user_id, post_id),
  CHECK (last_seen_at >= first_seen_at)
);

CREATE INDEX community_feed_impression_recent_idx
  ON community_feed_impression(user_id, last_seen_at DESC, post_id);

CREATE TABLE community_post_feedback (
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  post_id TEXT NOT NULL REFERENCES community_post(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('not_interested', 'hide')),
  reason_code TEXT CHECK (reason_code IS NULL OR length(reason_code) BETWEEN 1 AND 80),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, post_id)
);

CREATE INDEX community_post_feedback_post_idx
  ON community_post_feedback(post_id, kind, created_at DESC, user_id);

CREATE TABLE community_notification (
  id TEXT PRIMARY KEY NOT NULL,
  recipient_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  actor_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (
    kind IN ('comment', 'reply', 'post_reaction', 'comment_reaction', 'follow', 'mention', 'moderation')
  ),
  post_id TEXT REFERENCES community_post(id) ON DELETE CASCADE,
  comment_id TEXT REFERENCES community_comment(id) ON DELETE CASCADE,
  moderation_case_id TEXT REFERENCES community_moderation_case(id) ON DELETE CASCADE,
  activation_id TEXT CHECK (activation_id IS NULL OR length(activation_id) = 36),
  created_at INTEGER NOT NULL,
  read_at INTEGER,
  CHECK (
    (kind IN ('comment', 'reply') AND post_id IS NOT NULL AND comment_id IS NOT NULL
      AND moderation_case_id IS NULL)
    OR (kind = 'post_reaction' AND post_id IS NOT NULL AND comment_id IS NULL
      AND moderation_case_id IS NULL)
    OR (kind = 'comment_reaction' AND post_id IS NOT NULL AND comment_id IS NOT NULL
      AND moderation_case_id IS NULL)
    OR (kind = 'follow' AND post_id IS NULL AND comment_id IS NULL AND moderation_case_id IS NULL)
    OR (kind = 'mention' AND post_id IS NOT NULL AND moderation_case_id IS NULL)
    OR (kind = 'moderation' AND post_id IS NULL AND comment_id IS NULL
      AND moderation_case_id IS NOT NULL)
  ),
  CHECK (
    activation_id IS NULL OR kind IN ('post_reaction', 'comment_reaction', 'follow')
  ),
  CHECK (read_at IS NULL OR read_at >= created_at)
);

CREATE INDEX community_notification_inbox_idx
  ON community_notification(recipient_user_id, created_at DESC, id DESC);

CREATE INDEX community_notification_unread_idx
  ON community_notification(recipient_user_id, read_at, created_at DESC, id DESC);

CREATE UNIQUE INDEX community_notification_comment_unique_idx
  ON community_notification(recipient_user_id, comment_id, kind)
  WHERE kind IN ('comment', 'reply');

CREATE UNIQUE INDEX community_notification_activation_unique_idx
  ON community_notification(activation_id)
  WHERE activation_id IS NOT NULL;

CREATE UNIQUE INDEX community_notification_post_mention_unique_idx
  ON community_notification(recipient_user_id, post_id)
  WHERE kind = 'mention' AND comment_id IS NULL;

CREATE UNIQUE INDEX community_notification_comment_mention_unique_idx
  ON community_notification(recipient_user_id, comment_id)
  WHERE kind = 'mention' AND comment_id IS NOT NULL;

CREATE UNIQUE INDEX community_notification_moderation_unique_idx
  ON community_notification(recipient_user_id, moderation_case_id)
  WHERE kind = 'moderation';

CREATE TRIGGER community_comment_after_insert
AFTER INSERT ON community_comment
WHEN NEW.deleted_at IS NULL AND NEW.hidden_at IS NULL AND NEW.moderation_status = 'allow'
BEGIN
  UPDATE community_post SET comment_count = comment_count + 1 WHERE id = NEW.post_id;
END;

CREATE TRIGGER community_comment_after_delete
AFTER DELETE ON community_comment
WHEN OLD.deleted_at IS NULL AND OLD.hidden_at IS NULL AND OLD.moderation_status = 'allow'
BEGIN
  UPDATE community_post SET comment_count = max(0, comment_count - 1) WHERE id = OLD.post_id;
END;

CREATE TRIGGER community_comment_after_stops_being_counted
AFTER UPDATE OF deleted_at, hidden_at, moderation_status ON community_comment
WHEN OLD.deleted_at IS NULL
  AND OLD.hidden_at IS NULL
  AND OLD.moderation_status = 'allow'
  AND NOT (
    NEW.deleted_at IS NULL
    AND NEW.hidden_at IS NULL
    AND NEW.moderation_status = 'allow'
  )
BEGIN
  UPDATE community_post SET comment_count = max(0, comment_count - 1) WHERE id = NEW.post_id;
END;

CREATE TRIGGER community_comment_after_becomes_counted
AFTER UPDATE OF deleted_at, hidden_at, moderation_status ON community_comment
WHEN NOT (
    OLD.deleted_at IS NULL
    AND OLD.hidden_at IS NULL
    AND OLD.moderation_status = 'allow'
  )
  AND NEW.deleted_at IS NULL
  AND NEW.hidden_at IS NULL
  AND NEW.moderation_status = 'allow'
BEGIN
  UPDATE community_post SET comment_count = comment_count + 1 WHERE id = NEW.post_id;
END;

CREATE INDEX community_post_moderation_idx
  ON community_post(moderation_status, status, deleted_at, created_at DESC, id DESC);

CREATE INDEX community_comment_moderation_idx
  ON community_comment(post_id, moderation_status, deleted_at, created_at, id);

CREATE INDEX community_comment_latest_idx
  ON community_comment(post_id, parent_id, created_at DESC, id DESC)
  WHERE deleted_at IS NULL AND hidden_at IS NULL AND moderation_status = 'allow';

CREATE INDEX community_comment_hot_idx
  ON community_comment(post_id, parent_id, like_count DESC, created_at DESC, id DESC)
  WHERE deleted_at IS NULL AND hidden_at IS NULL AND moderation_status = 'allow';

CREATE TABLE community_attachment (
  id TEXT PRIMARY KEY NOT NULL,
  owner_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL DEFAULT 'post' CHECK (purpose IN ('avatar', 'post', 'work-cover')),
  idempotency_key TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL CHECK (length(original_name) BETWEEN 1 AND 160),
  media_type TEXT NOT NULL
    CHECK (media_type IN ('image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'video/mp4', 'video/webm', 'video/quicktime', 'text/plain')),
  declared_size INTEGER NOT NULL CHECK (declared_size BETWEEN 1 AND 134217728),
  byte_size INTEGER CHECK (byte_size IS NULL OR byte_size = declared_size),
  width INTEGER CHECK (width IS NULL OR width > 0),
  height INTEGER CHECK (height IS NULL OR height > 0),
  r2_upload_id TEXT UNIQUE,
  sha256 TEXT CHECK (sha256 IS NULL OR (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*')),
  r2_etag TEXT,
  r2_version TEXT,
  status TEXT NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'scanning', 'ready', 'review', 'rejected', 'deleted')),
  moderation_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (moderation_status IN ('pending', 'allow', 'review', 'block')),
  failure_code TEXT CHECK (failure_code IS NULL OR length(failure_code) <= 80),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  object_deleted_at INTEGER,
  UNIQUE(owner_user_id, idempotency_key),
  CHECK (deleted_at IS NULL OR status = 'deleted'),
  CHECK (object_deleted_at IS NULL OR deleted_at IS NOT NULL)
);

CREATE INDEX community_attachment_owner_idx
  ON community_attachment(owner_user_id, status, created_at DESC, id DESC);

CREATE INDEX community_attachment_cleanup_idx
  ON community_attachment(status, expires_at, updated_at, id);

CREATE TABLE community_attachment_part (
  attachment_id TEXT NOT NULL REFERENCES community_attachment(id) ON DELETE CASCADE,
  part_number INTEGER NOT NULL CHECK (part_number BETWEEN 1 AND 10000),
  etag TEXT NOT NULL CHECK (length(etag) BETWEEN 1 AND 200),
  byte_size INTEGER NOT NULL CHECK (byte_size >= 1),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (attachment_id, part_number)
);

CREATE INDEX community_attachment_part_lookup_idx
  ON community_attachment_part(attachment_id, part_number);

CREATE TABLE community_profile_avatar (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES community_profile(user_id) ON DELETE CASCADE,
  attachment_id TEXT NOT NULL UNIQUE REFERENCES community_attachment(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at INTEGER NOT NULL
);

CREATE TRIGGER community_profile_avatar_before_insert
BEFORE INSERT ON community_profile_avatar
WHEN NOT EXISTS (
  SELECT 1
  FROM community_attachment AS attachment
  WHERE attachment.id = NEW.attachment_id
    AND attachment.owner_user_id = NEW.user_id
    AND attachment.purpose = 'avatar'
    AND attachment.status = 'ready'
    AND attachment.moderation_status = 'allow'
    AND attachment.deleted_at IS NULL
)
BEGIN
  SELECT RAISE(ABORT, 'avatar must be an allowed avatar attachment owned by the user');
END;

CREATE TRIGGER community_profile_avatar_before_update
BEFORE UPDATE OF user_id, attachment_id ON community_profile_avatar
WHEN NOT EXISTS (
  SELECT 1
  FROM community_attachment AS attachment
  WHERE attachment.id = NEW.attachment_id
    AND attachment.owner_user_id = NEW.user_id
    AND attachment.purpose = 'avatar'
    AND attachment.status = 'ready'
    AND attachment.moderation_status = 'allow'
    AND attachment.deleted_at IS NULL
)
BEGIN
  SELECT RAISE(ABORT, 'avatar must be an allowed avatar attachment owned by the user');
END;

CREATE TABLE community_post_attachment (
  post_id TEXT NOT NULL REFERENCES community_post(id) ON DELETE CASCADE,
  attachment_id TEXT NOT NULL UNIQUE REFERENCES community_attachment(id) ON DELETE RESTRICT,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 15),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, attachment_id),
  UNIQUE(post_id, position)
);

CREATE INDEX community_post_attachment_post_idx
  ON community_post_attachment(post_id, position, attachment_id);

CREATE TABLE community_post_revision_attachment (
  post_id TEXT NOT NULL,
  revision_number INTEGER NOT NULL,
  attachment_id TEXT NOT NULL REFERENCES community_attachment(id) ON DELETE RESTRICT,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 15),
  PRIMARY KEY (post_id, revision_number, attachment_id),
  UNIQUE(post_id, revision_number, position),
  FOREIGN KEY (post_id, revision_number)
    REFERENCES community_post_revision(post_id, revision_number) ON DELETE RESTRICT
);

CREATE INDEX community_post_revision_attachment_lookup_idx
  ON community_post_revision_attachment(attachment_id, post_id, revision_number DESC);

CREATE TABLE community_post_revision_seal (
  post_id TEXT NOT NULL,
  revision_number INTEGER NOT NULL,
  sealed_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, revision_number),
  FOREIGN KEY (post_id, revision_number)
    REFERENCES community_post_revision(post_id, revision_number) ON DELETE RESTRICT
);

CREATE TABLE community_moderation_case (
  id TEXT PRIMARY KEY NOT NULL,
  entity_kind TEXT NOT NULL CHECK (entity_kind IN ('post', 'comment', 'attachment', 'profile-name')),
  entity_id TEXT NOT NULL,
  entity_revision INTEGER NOT NULL DEFAULT 1 CHECK (entity_revision >= 1),
  policy_generation INTEGER NOT NULL DEFAULT 1 CHECK (policy_generation >= 1),
  policy_version TEXT NOT NULL CHECK (length(policy_version) BETWEEN 1 AND 80),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'allow', 'review', 'block', 'superseded')),
  source TEXT NOT NULL DEFAULT 'system'
    CHECK (source IN ('deterministic', 'ai', 'appeal', 'manual', 'system')),
  categories_json TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(categories_json) AND json_type(categories_json) = 'array'),
  reason_code TEXT CHECK (reason_code IS NULL OR length(reason_code) <= 80),
  model_id TEXT CHECK (model_id IS NULL OR length(model_id) <= 160),
  reviewer_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  decision_token TEXT NOT NULL CHECK (length(decision_token) = 36),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER,
  UNIQUE(entity_kind, entity_id, policy_generation, entity_revision),
  CHECK (entity_kind IN ('post', 'comment', 'profile-name') OR entity_revision = 1),
  CHECK (updated_at >= created_at),
  CHECK (
    (status = 'pending' AND completed_at IS NULL)
    OR (status <> 'pending' AND completed_at IS NOT NULL AND completed_at >= created_at)
  )
);

CREATE INDEX community_moderation_case_queue_idx
  ON community_moderation_case(status, updated_at, id);

CREATE INDEX community_moderation_case_entity_idx
  ON community_moderation_case(entity_kind, entity_id, entity_revision DESC, created_at DESC);

CREATE INDEX community_moderation_case_generation_idx
  ON community_moderation_case(entity_kind, entity_id, entity_revision, policy_generation DESC);

CREATE TABLE community_moderation_job (
  id TEXT PRIMARY KEY NOT NULL,
  case_id TEXT NOT NULL REFERENCES community_moderation_case(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'processing', 'succeeded', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  lease_token TEXT UNIQUE CHECK (lease_token IS NULL OR length(lease_token) = 36),
  lease_until INTEGER,
  dispatch_token TEXT UNIQUE CHECK (dispatch_token IS NULL OR length(dispatch_token) = 36),
  dispatched_at INTEGER,
  next_attempt_at INTEGER NOT NULL,
  dispatch_attempts INTEGER NOT NULL DEFAULT 0 CHECK (dispatch_attempts >= 0),
  last_error_code TEXT CHECK (last_error_code IS NULL OR length(last_error_code) <= 80),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (updated_at >= created_at),
  CHECK (dispatched_at IS NULL OR dispatched_at >= created_at),
  CHECK (
    (status = 'processing' AND lease_token IS NOT NULL AND lease_until IS NOT NULL)
    OR (status <> 'processing' AND lease_token IS NULL AND lease_until IS NULL)
  ),
  CHECK (dispatch_token IS NULL OR status = 'queued')
);

CREATE TRIGGER community_moderation_job_pending_case_before_insert
BEFORE INSERT ON community_moderation_job
WHEN NOT EXISTS (
  SELECT 1 FROM community_moderation_case AS pending_case
  WHERE pending_case.id = NEW.case_id
    AND pending_case.status = 'pending'
    AND pending_case.source NOT IN ('appeal', 'manual')
)
BEGIN
  SELECT RAISE(ABORT, 'moderation jobs require an automated pending case');
END;

CREATE INDEX community_moderation_job_status_idx
  ON community_moderation_job(status, next_attempt_at, updated_at, id);

CREATE UNIQUE INDEX community_moderation_job_case_idx
  ON community_moderation_job(case_id);

CREATE INDEX community_moderation_job_lease_idx
  ON community_moderation_job(status, lease_until, id);

CREATE INDEX community_moderation_job_outbox_idx
  ON community_moderation_job(status, next_attempt_at, dispatched_at, updated_at, id);

CREATE TABLE community_moderation_event (
  id TEXT PRIMARY KEY NOT NULL,
  case_id TEXT NOT NULL REFERENCES community_moderation_case(id) ON DELETE CASCADE,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('system', 'model', 'moderator')),
  actor_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  from_status TEXT CHECK (
    from_status IS NULL OR from_status IN ('pending', 'allow', 'review', 'block', 'superseded')
  ),
  to_status TEXT NOT NULL CHECK (to_status IN ('pending', 'allow', 'review', 'block', 'superseded')),
  reason_code TEXT NOT NULL CHECK (length(reason_code) BETWEEN 1 AND 80),
  categories_json TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(categories_json) AND json_type(categories_json) = 'array'),
  model_id TEXT CHECK (model_id IS NULL OR length(model_id) <= 160),
  decision_token TEXT NOT NULL CHECK (length(decision_token) = 36),
  created_at INTEGER NOT NULL
);

CREATE INDEX community_moderation_event_case_idx
  ON community_moderation_event(case_id, created_at, id);

CREATE UNIQUE INDEX community_moderation_event_decision_idx
  ON community_moderation_event(case_id, decision_token);

CREATE TABLE community_appeal (
  id TEXT PRIMARY KEY NOT NULL,
  case_id TEXT NOT NULL REFERENCES community_moderation_case(id) ON DELETE CASCADE,
  appellant_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  statement TEXT NOT NULL CHECK (length(statement) BETWEEN 1 AND 2000),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'rejected', 'superseded')),
  reviewer_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  resolution_reason_code TEXT CHECK (
    resolution_reason_code IS NULL OR length(resolution_reason_code) BETWEEN 1 AND 80
  ),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  resolution_id TEXT UNIQUE CHECK (resolution_id IS NULL OR length(resolution_id) = 36),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  resolved_at INTEGER,
  UNIQUE(case_id, appellant_user_id),
  CHECK (
    (status = 'pending' AND reviewer_user_id IS NULL AND resolution_reason_code IS NULL
      AND resolution_id IS NULL AND resolved_at IS NULL)
    OR
    (status IN ('accepted', 'rejected') AND reviewer_user_id IS NOT NULL
      AND resolution_reason_code IS NOT NULL AND resolution_id IS NOT NULL AND resolved_at IS NOT NULL)
    OR
    (status = 'superseded' AND reviewer_user_id IS NULL
      AND resolution_reason_code = 'system.entity_revision_superseded'
      AND resolution_id IS NOT NULL AND resolved_at IS NOT NULL)
  )
);

CREATE INDEX community_appeal_status_idx
  ON community_appeal(status, created_at, id);

CREATE INDEX community_appeal_user_idx
  ON community_appeal(appellant_user_id, created_at DESC, id DESC);

CREATE TABLE community_content_report (
  id TEXT PRIMARY KEY NOT NULL,
  reporter_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  post_id TEXT REFERENCES community_post(id) ON DELETE CASCADE,
  comment_id TEXT REFERENCES community_comment(id) ON DELETE CASCADE,
  reported_user_id TEXT REFERENCES "user"(id) ON DELETE CASCADE,
  target_revision INTEGER CHECK (target_revision IS NULL OR target_revision >= 1),
  reason_code TEXT NOT NULL CHECK (
    reason_code IN (
      'spam', 'harassment', 'hate', 'sexual', 'violence', 'privacy',
      'copyright', 'misinformation', 'other'
    )
  ),
  detail TEXT CHECK (detail IS NULL OR length(detail) <= 2000),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'reviewing', 'resolved', 'dismissed')),
  reviewer_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  resolution_reason_code TEXT CHECK (
    resolution_reason_code IS NULL OR length(resolution_reason_code) BETWEEN 1 AND 80
  ),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  resolved_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  FOREIGN KEY (post_id, target_revision)
    REFERENCES community_post_revision(post_id, revision_number) ON DELETE RESTRICT,
  FOREIGN KEY (comment_id, target_revision)
    REFERENCES community_comment_revision(comment_id, revision_number) ON DELETE RESTRICT,
  CHECK (
    (post_id IS NOT NULL) + (comment_id IS NOT NULL) + (reported_user_id IS NOT NULL) = 1
  ),
  CHECK (
    ((post_id IS NOT NULL OR comment_id IS NOT NULL) AND target_revision IS NOT NULL)
    OR (reported_user_id IS NOT NULL AND target_revision IS NULL)
  ),
  CHECK (updated_at >= created_at),
  CHECK (resolved_at IS NULL OR resolved_at >= created_at),
  CHECK (
    (status = 'pending' AND reviewer_user_id IS NULL
      AND resolution_reason_code IS NULL AND resolved_at IS NULL)
    OR (status = 'reviewing' AND reviewer_user_id IS NOT NULL
      AND resolution_reason_code IS NULL AND resolved_at IS NULL)
    OR (status IN ('resolved', 'dismissed') AND reviewer_user_id IS NOT NULL
      AND resolution_reason_code IS NOT NULL AND resolved_at IS NOT NULL)
  )
);

CREATE INDEX community_content_report_queue_idx
  ON community_content_report(status, updated_at, id);

CREATE INDEX community_content_report_reporter_idx
  ON community_content_report(reporter_user_id, created_at DESC, id DESC);

CREATE UNIQUE INDEX community_content_report_active_post_idx
  ON community_content_report(reporter_user_id, post_id)
  WHERE post_id IS NOT NULL AND status IN ('pending', 'reviewing');

CREATE UNIQUE INDEX community_content_report_active_comment_idx
  ON community_content_report(reporter_user_id, comment_id)
  WHERE comment_id IS NOT NULL AND status IN ('pending', 'reviewing');

CREATE UNIQUE INDEX community_content_report_active_user_idx
  ON community_content_report(reporter_user_id, reported_user_id)
  WHERE reported_user_id IS NOT NULL AND status IN ('pending', 'reviewing');

CREATE TABLE community_role_event (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  from_role TEXT NOT NULL CHECK (from_role IN ('member', 'moderator', 'admin')),
  to_role TEXT NOT NULL CHECK (to_role IN ('member', 'moderator', 'admin')),
  actor_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  reason_code TEXT NOT NULL CHECK (length(reason_code) BETWEEN 1 AND 80),
  created_at INTEGER NOT NULL,
  CHECK (from_role <> to_role)
);

CREATE INDEX community_role_event_user_idx
  ON community_role_event(user_id, created_at DESC, id DESC);

CREATE TABLE community_user_restriction (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK (kind IN ('sign_in', 'write', 'upload')),
  reason_code TEXT NOT NULL CHECK (length(reason_code) BETWEEN 1 AND 80),
  actor_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  expires_at INTEGER,
  revoked_at INTEGER,
  revoked_by_user_id TEXT REFERENCES "user"(id) ON DELETE RESTRICT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  CHECK (expires_at IS NULL OR expires_at > created_at),
  CHECK ((revoked_at IS NULL) = (revoked_by_user_id IS NULL))
);

CREATE UNIQUE INDEX community_user_restriction_active_idx
  ON community_user_restriction(user_id, kind)
  WHERE revoked_at IS NULL;

CREATE INDEX community_user_restriction_user_idx
  ON community_user_restriction(user_id, created_at DESC, id DESC);

CREATE TABLE community_user_restriction_event (
  id TEXT PRIMARY KEY NOT NULL,
  restriction_id TEXT NOT NULL REFERENCES community_user_restriction(id) ON DELETE RESTRICT,
  event_kind TEXT NOT NULL CHECK (event_kind IN ('issued', 'extended', 'revoked', 'expired')),
  actor_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  reason_code TEXT NOT NULL CHECK (length(reason_code) BETWEEN 1 AND 80),
  previous_expires_at INTEGER,
  next_expires_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX community_user_restriction_event_history_idx
  ON community_user_restriction_event(restriction_id, created_at DESC, id DESC);

CREATE TABLE admin_operation (
  id TEXT PRIMARY KEY NOT NULL,
  actor_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK (length(action) BETWEEN 1 AND 80),
  target_kind TEXT NOT NULL CHECK (length(target_kind) BETWEEN 1 AND 40),
  target_id TEXT CHECK (target_id IS NULL OR length(target_id) BETWEEN 1 AND 200),
  status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'succeeded', 'failed')),
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 16 AND 128),
  request_id TEXT NOT NULL CHECK (length(request_id) BETWEEN 1 AND 128),
  external_ref TEXT CHECK (external_ref IS NULL OR length(external_ref) <= 500),
  error_code TEXT CHECK (error_code IS NULL OR length(error_code) <= 80),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER,
  UNIQUE(actor_user_id, idempotency_key),
  CHECK (completed_at IS NULL OR completed_at >= created_at)
);

CREATE INDEX admin_operation_status_idx
  ON admin_operation(status, updated_at, id);

CREATE INDEX admin_operation_actor_idx
  ON admin_operation(actor_user_id, created_at DESC, id DESC);

CREATE TABLE admin_operation_event (
  id TEXT PRIMARY KEY NOT NULL,
  operation_id TEXT NOT NULL REFERENCES admin_operation(id) ON DELETE CASCADE,
  from_status TEXT CHECK (from_status IS NULL OR from_status IN ('pending', 'running', 'succeeded', 'failed')),
  to_status TEXT NOT NULL CHECK (to_status IN ('pending', 'running', 'succeeded', 'failed')),
  detail_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail_json) AND json_type(detail_json) = 'object'),
  created_at INTEGER NOT NULL
);

CREATE INDEX admin_operation_event_operation_idx
  ON admin_operation_event(operation_id, created_at, id);

CREATE TABLE resource_server (
  slug TEXT PRIMARY KEY NOT NULL CHECK (
    length(slug) BETWEEN 1 AND 32
    AND slug NOT GLOB '*[^a-z0-9-]*'
    AND substr(slug, 1, 1) GLOB '[a-z0-9]'
    AND substr(slug, -1, 1) GLOB '[a-z0-9]'
  ),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 80),
  region TEXT NOT NULL CHECK (region IN ('global', 'jp', 'kr', 'tw', 'cn', 'en')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'retired')),
  resource_prefix TEXT NOT NULL UNIQUE CHECK (resource_prefix = 'servers/' || slug),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  created_by TEXT REFERENCES "user"(id) ON DELETE RESTRICT,
  updated_by TEXT REFERENCES "user"(id) ON DELETE RESTRICT,
  CHECK (updated_at >= created_at)
);

CREATE INDEX resource_server_status_idx
  ON resource_server(status, region, display_name, slug);

-- Built-in bootstrap rows have no actor because a fresh database has no users
-- yet. All later admin mutations record both operator fields.
INSERT INTO resource_server
  (slug, display_name, region, status, resource_prefix, version,
   created_at, updated_at, created_by, updated_by)
VALUES ('jp-cbt', 'Japan CBT', 'jp', 'active', 'servers/jp-cbt', 1, 0, 0, NULL, NULL);
INSERT INTO resource_server
  (slug, display_name, region, status, resource_prefix, version,
   created_at, updated_at, created_by, updated_by)
VALUES ('intl-cbt', 'Global CBT', 'global', 'active', 'servers/intl-cbt', 1, 0, 0, NULL, NULL);
INSERT INTO resource_server
  (slug, display_name, region, status, resource_prefix, version,
   created_at, updated_at, created_by, updated_by)
VALUES ('intl', 'Global', 'global', 'active', 'servers/intl', 1, 0, 0, NULL, NULL);
INSERT INTO resource_server
  (slug, display_name, region, status, resource_prefix, version,
   created_at, updated_at, created_by, updated_by)
VALUES ('jp', 'JP', 'jp', 'active', 'servers/jp', 1, 0, 0, NULL, NULL);

CREATE TABLE resource_package_upload (
  id TEXT PRIMARY KEY NOT NULL,
  owner_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  server TEXT NOT NULL REFERENCES resource_server(slug) ON DELETE RESTRICT,
  object_key TEXT NOT NULL UNIQUE,
  r2_upload_id TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL CHECK (length(file_name) BETWEEN 1 AND 160),
  media_type TEXT NOT NULL CHECK (media_type = 'application/zip'),
  declared_size INTEGER NOT NULL CHECK (declared_size BETWEEN 1 AND 2147483648),
  expected_sha256 TEXT NOT NULL CHECK (
    length(expected_sha256) = 64 AND expected_sha256 NOT GLOB '*[^0-9a-f]*'
  ),
  verified_sha256 TEXT CHECK (
    verified_sha256 IS NULL OR (length(verified_sha256) = 64 AND verified_sha256 NOT GLOB '*[^0-9a-f]*')
  ),
  status TEXT NOT NULL CHECK (
    status IN ('reserved', 'uploading', 'uploaded', 'verifying', 'ready', 'processing', 'succeeded', 'failed', 'expired')
  ),
  expires_at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER,
  CHECK (completed_at IS NULL OR completed_at >= created_at)
);

CREATE INDEX resource_package_upload_status_idx
  ON resource_package_upload(status, updated_at, id);

CREATE TABLE resource_package_part (
  upload_id TEXT NOT NULL REFERENCES resource_package_upload(id) ON DELETE CASCADE,
  part_number INTEGER NOT NULL CHECK (part_number BETWEEN 1 AND 10000),
  etag TEXT NOT NULL CHECK (length(etag) BETWEEN 1 AND 200),
  byte_size INTEGER NOT NULL CHECK (byte_size >= 1),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (upload_id, part_number)
);

CREATE TABLE resource_run (
  id TEXT PRIMARY KEY NOT NULL,
  operation_id TEXT NOT NULL UNIQUE REFERENCES admin_operation(id) ON DELETE RESTRICT,
  server TEXT NOT NULL REFERENCES resource_server(slug) ON DELETE RESTRICT,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('github', 'package')),
  source_ref TEXT NOT NULL CHECK (length(source_ref) BETWEEN 1 AND 500),
  github_run_id INTEGER,
  github_run_url TEXT CHECK (github_run_url IS NULL OR github_run_url GLOB 'https://github.com/*'),
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed')),
  conclusion TEXT CHECK (conclusion IS NULL OR length(conclusion) BETWEEN 1 AND 40),
  release_id TEXT CHECK (release_id IS NULL OR length(release_id) BETWEEN 1 AND 160),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER,
  CHECK (completed_at IS NULL OR completed_at >= created_at)
);

CREATE INDEX resource_run_status_idx
  ON resource_run(status, updated_at, id);

CREATE TRIGGER community_post_attachment_ready_before_insert
BEFORE INSERT ON community_post_attachment
WHEN NOT EXISTS (
  SELECT 1 FROM community_attachment AS attachment
  JOIN community_post AS post ON post.id = NEW.post_id
  WHERE attachment.id = NEW.attachment_id
    AND attachment.purpose = 'post'
    AND attachment.deleted_at IS NULL
    AND attachment.byte_size = attachment.declared_size
    AND attachment.sha256 IS NOT NULL AND attachment.r2_etag IS NOT NULL
    AND attachment.r2_version IS NOT NULL
    AND (
      (attachment.status = 'ready' AND attachment.moderation_status = 'allow')
      OR (post.moderation_status = 'pending'
          AND attachment.status IN ('scanning', 'review')
          AND attachment.moderation_status IN ('pending', 'review'))
    )
)
BEGIN
  SELECT RAISE(ABORT, 'attachment must be uploaded or ready and allowed');
END;

CREATE TRIGGER community_post_attachment_publication_before_allow
BEFORE UPDATE OF moderation_status ON community_post
WHEN NEW.moderation_status = 'allow' AND NOT (NOT EXISTS (
  SELECT 1 FROM community_post_attachment AS publication_link
  JOIN community_attachment AS publication_attachment ON publication_attachment.id = publication_link.attachment_id
  WHERE publication_link.post_id = NEW.id
    AND (publication_attachment.status <> 'ready' OR publication_attachment.moderation_status <> 'allow'
         OR publication_attachment.deleted_at IS NOT NULL OR publication_attachment.purpose <> 'post'
         OR publication_attachment.owner_user_id <> NEW.author_id
         OR publication_attachment.byte_size IS NULL
         OR publication_attachment.byte_size <> publication_attachment.declared_size
         OR publication_attachment.sha256 IS NULL OR publication_attachment.r2_etag IS NULL
         OR publication_attachment.r2_version IS NULL
         OR EXISTS (
           SELECT 1 FROM community_media_job AS publication_media
           WHERE publication_media.attachment_id = publication_attachment.id
             AND (publication_media.state <> 'ready' OR NOT EXISTS (
               SELECT 1 FROM community_attachment_variant AS publication_variant
               WHERE publication_variant.attachment_id = publication_attachment.id
                 AND publication_variant.kind = 'moderation'
             ))
         ))
))
BEGIN
  SELECT RAISE(ABORT, 'post attachments must be ready and allowed before publication');
END;

CREATE TRIGGER community_post_attachment_owner_before_insert
BEFORE INSERT ON community_post_attachment
WHEN NOT EXISTS (
  SELECT 1
  FROM community_attachment AS attachment
  JOIN community_post AS post ON post.id = NEW.post_id
  WHERE attachment.id = NEW.attachment_id
    AND attachment.owner_user_id = post.author_id
    AND post.deleted_at IS NULL
)
BEGIN
  SELECT RAISE(ABORT, 'attachment and post must share an owner');
END;

CREATE TRIGGER community_post_attachment_immutable
BEFORE UPDATE OF post_id, attachment_id ON community_post_attachment
WHEN NEW.post_id <> OLD.post_id OR NEW.attachment_id <> OLD.attachment_id
BEGIN
  SELECT RAISE(ABORT, 'attachment link identity is immutable');
END;

-- User-authored stories and charts keep only searchable metadata in D1. The
-- actual document/chart payload is versioned in R2 and addressed by key + hash.
CREATE TABLE community_work (
  id TEXT PRIMARY KEY NOT NULL,
  owner_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK (kind IN ('story', 'chart')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  summary TEXT CHECK (summary IS NULL OR length(summary) <= 1000),
  cover_attachment_id TEXT REFERENCES community_attachment(id) ON DELETE SET NULL,
  visibility TEXT NOT NULL DEFAULT 'private'
    CHECK (visibility IN ('public', 'protected', 'private')),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'archived')),
  moderation_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (moderation_status IN ('pending', 'allow', 'review', 'block')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  published_at INTEGER,
  archived_at INTEGER,
  deleted_at INTEGER,
  CHECK (updated_at >= created_at),
  CHECK (published_at IS NULL OR published_at >= created_at),
  CHECK (archived_at IS NULL OR archived_at >= created_at),
  CHECK (deleted_at IS NULL OR deleted_at >= created_at),
  CHECK (
    (status = 'draft' AND published_at IS NULL)
    OR (status IN ('published', 'archived') AND published_at IS NOT NULL)
  ),
  CHECK ((status = 'archived') = (archived_at IS NOT NULL))
);

CREATE INDEX community_work_owner_idx
  ON community_work(owner_user_id, status, updated_at DESC, id DESC);

CREATE INDEX community_work_public_idx
  ON community_work(kind, visibility, status, moderation_status, published_at DESC, id DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE community_work_revision (
  id TEXT PRIMARY KEY NOT NULL,
  work_id TEXT NOT NULL REFERENCES community_work(id) ON DELETE CASCADE,
  revision_number INTEGER NOT NULL CHECK (revision_number >= 1),
  editor_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  payload_object_key TEXT NOT NULL UNIQUE CHECK (length(payload_object_key) BETWEEN 1 AND 1024),
  payload_sha256 TEXT NOT NULL CHECK (
    length(payload_sha256) = 64 AND payload_sha256 NOT GLOB '*[^0-9a-f]*'
  ),
  payload_byte_size INTEGER NOT NULL CHECK (payload_byte_size BETWEEN 1 AND 1073741824),
  payload_media_type TEXT NOT NULL
    CHECK (payload_media_type IN ('application/json', 'application/octet-stream', 'application/zip')),
  schema_version TEXT NOT NULL CHECK (length(schema_version) BETWEEN 1 AND 80),
  change_summary TEXT CHECK (change_summary IS NULL OR length(change_summary) <= 500),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'review', 'published', 'rejected', 'superseded')),
  created_at INTEGER NOT NULL,
  published_at INTEGER,
  UNIQUE(work_id, revision_number),
  CHECK (
    (status IN ('published', 'superseded') AND published_at IS NOT NULL AND published_at >= created_at)
    OR (status IN ('draft', 'review', 'rejected') AND published_at IS NULL)
  )
);

CREATE INDEX community_work_revision_history_idx
  ON community_work_revision(work_id, revision_number DESC, id DESC);

CREATE UNIQUE INDEX community_work_revision_published_idx
  ON community_work_revision(work_id)
  WHERE status = 'published';

CREATE TRIGGER community_work_revision_payload_immutable_before_update
BEFORE UPDATE OF work_id, revision_number, editor_user_id, payload_object_key,
  payload_sha256, payload_byte_size, payload_media_type, schema_version, created_at
ON community_work_revision
WHEN NEW.work_id <> OLD.work_id
  OR NEW.revision_number <> OLD.revision_number
  OR NEW.editor_user_id <> OLD.editor_user_id
  OR NEW.payload_object_key <> OLD.payload_object_key
  OR NEW.payload_sha256 <> OLD.payload_sha256
  OR NEW.payload_byte_size <> OLD.payload_byte_size
  OR NEW.payload_media_type <> OLD.payload_media_type
  OR NEW.schema_version <> OLD.schema_version
  OR NEW.created_at <> OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'work revision payload metadata is immutable');
END;

CREATE TABLE community_work_collaborator (
  work_id TEXT NOT NULL REFERENCES community_work(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  role TEXT NOT NULL CHECK (role IN ('coauthor', 'editor', 'viewer')),
  invited_by_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (work_id, user_id),
  CHECK (updated_at >= created_at)
);

CREATE INDEX community_work_collaborator_user_idx
  ON community_work_collaborator(user_id, updated_at DESC, work_id);

CREATE TABLE community_post_work (
  post_id TEXT PRIMARY KEY NOT NULL REFERENCES community_post(id) ON DELETE CASCADE,
  work_id TEXT NOT NULL REFERENCES community_work(id) ON DELETE RESTRICT,
  created_at INTEGER NOT NULL
);

CREATE INDEX community_post_work_work_idx
  ON community_post_work(work_id, created_at DESC, post_id);

-- Linked game accounts contain only public identifiers and sync state. Provider
-- credentials/tokens must remain in secret storage and never enter D1.
CREATE TABLE community_game_account (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  provider TEXT NOT NULL CHECK (length(provider) BETWEEN 1 AND 40),
  region TEXT NOT NULL CHECK (length(region) BETWEEN 1 AND 24),
  external_account_id TEXT NOT NULL CHECK (length(external_account_id) BETWEEN 1 AND 80),
  display_name TEXT CHECK (display_name IS NULL OR length(display_name) BETWEEN 1 AND 80),
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('public', 'private')),
  verification_status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending', 'verified', 'revoked')),
  verified_at INTEGER,
  last_synced_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  UNIQUE(provider, region, external_account_id),
  CHECK (updated_at >= created_at),
  CHECK (
    (verification_status = 'verified' AND verified_at IS NOT NULL)
    OR (verification_status IN ('unverified', 'pending') AND verified_at IS NULL)
    OR verification_status = 'revoked'
  ),
  CHECK (last_synced_at IS NULL OR last_synced_at >= created_at),
  CHECK (deleted_at IS NULL OR deleted_at >= created_at)
);

CREATE INDEX community_game_account_user_idx
  ON community_game_account(user_id, visibility, updated_at DESC, id DESC);

CREATE TABLE community_game_account_snapshot (
  id TEXT PRIMARY KEY NOT NULL,
  game_account_id TEXT NOT NULL REFERENCES community_game_account(id) ON DELETE CASCADE,
  captured_at INTEGER NOT NULL,
  summary_json TEXT NOT NULL DEFAULT '{}'
    CHECK (json_valid(summary_json) AND json_type(summary_json) = 'object' AND length(summary_json) <= 8192),
  payload_object_key TEXT UNIQUE CHECK (
    payload_object_key IS NULL OR length(payload_object_key) BETWEEN 1 AND 1024
  ),
  payload_sha256 TEXT CHECK (
    payload_sha256 IS NULL
    OR (length(payload_sha256) = 64 AND payload_sha256 NOT GLOB '*[^0-9a-f]*')
  ),
  payload_byte_size INTEGER CHECK (payload_byte_size IS NULL OR payload_byte_size BETWEEN 1 AND 1073741824),
  schema_version TEXT NOT NULL CHECK (length(schema_version) BETWEEN 1 AND 80),
  created_at INTEGER NOT NULL,
  UNIQUE(game_account_id, captured_at),
  CHECK (
    (payload_object_key IS NULL AND payload_sha256 IS NULL AND payload_byte_size IS NULL)
    OR (payload_object_key IS NOT NULL AND payload_sha256 IS NOT NULL AND payload_byte_size IS NOT NULL)
  )
);

CREATE INDEX community_game_account_snapshot_history_idx
  ON community_game_account_snapshot(game_account_id, captured_at DESC, id DESC);

CREATE TRIGGER community_game_account_snapshot_immutable_before_update
BEFORE UPDATE ON community_game_account_snapshot
BEGIN
  SELECT RAISE(ABORT, 'game account snapshots are immutable');
END;

CREATE TRIGGER community_post_revision_owner_before_insert
BEFORE INSERT ON community_post_revision
WHEN NOT EXISTS (
  SELECT 1 FROM community_post
  WHERE id = NEW.post_id AND author_id = NEW.editor_user_id
)
BEGIN
  SELECT RAISE(ABORT, 'post revisions must be authored by the post owner');
END;

CREATE TRIGGER community_post_revision_sequence_before_insert
BEFORE INSERT ON community_post_revision
WHEN NEW.source_kind <> 'migration_snapshot'
  AND NEW.revision_number <> COALESCE(
    (SELECT max(revision_number) + 1 FROM community_post_revision WHERE post_id = NEW.post_id),
    1
  )
BEGIN
  SELECT RAISE(ABORT, 'post revisions must be sequential');
END;

CREATE TRIGGER community_post_revision_immutable_before_update
BEFORE UPDATE ON community_post_revision
BEGIN
  SELECT RAISE(ABORT, 'post revisions are immutable');
END;

CREATE TRIGGER community_post_revision_immutable_before_delete
BEFORE DELETE ON community_post_revision
BEGIN
  SELECT RAISE(ABORT, 'post revisions cannot be deleted');
END;

CREATE TRIGGER community_post_revision_tag_sealed_before_insert
BEFORE INSERT ON community_post_revision_tag
WHEN EXISTS (
  SELECT 1 FROM community_post_revision_seal
  WHERE post_id = NEW.post_id AND revision_number = NEW.revision_number
)
BEGIN
  SELECT RAISE(ABORT, 'sealed post revision tag snapshots cannot be extended');
END;

CREATE TRIGGER community_post_revision_tag_immutable_before_update
BEFORE UPDATE ON community_post_revision_tag
BEGIN
  SELECT RAISE(ABORT, 'post revision tag snapshots are immutable');
END;

CREATE TRIGGER community_post_revision_tag_immutable_before_delete
BEFORE DELETE ON community_post_revision_tag
BEGIN
  SELECT RAISE(ABORT, 'post revision tag snapshots cannot be deleted');
END;

CREATE TRIGGER community_post_revision_attachment_sealed_before_insert
BEFORE INSERT ON community_post_revision_attachment
WHEN EXISTS (
  SELECT 1 FROM community_post_revision_seal
  WHERE post_id = NEW.post_id AND revision_number = NEW.revision_number
)
BEGIN
  SELECT RAISE(ABORT, 'sealed post revision attachment snapshots cannot be extended');
END;

CREATE TRIGGER community_post_revision_attachment_immutable_before_update
BEFORE UPDATE ON community_post_revision_attachment
BEGIN
  SELECT RAISE(ABORT, 'post revision attachment snapshots are immutable');
END;

CREATE TRIGGER community_post_revision_attachment_immutable_before_delete
BEFORE DELETE ON community_post_revision_attachment
BEGIN
  SELECT RAISE(ABORT, 'post revision attachment snapshots cannot be deleted');
END;

CREATE TRIGGER community_post_revision_seal_immutable_before_update
BEFORE UPDATE ON community_post_revision_seal
BEGIN
  SELECT RAISE(ABORT, 'post revision seals are immutable');
END;

CREATE TRIGGER community_post_revision_seal_duplicate_before_insert
BEFORE INSERT ON community_post_revision_seal
WHEN EXISTS (
  SELECT 1 FROM community_post_revision_seal
  WHERE post_id = NEW.post_id AND revision_number = NEW.revision_number
)
BEGIN
  SELECT RAISE(ABORT, 'post revision seals cannot be replaced');
END;

CREATE TRIGGER community_post_revision_seal_immutable_before_delete
BEFORE DELETE ON community_post_revision_seal
BEGIN
  SELECT RAISE(ABORT, 'post revision seals cannot be deleted');
END;

CREATE TRIGGER community_post_content_revision_before_update
BEFORE UPDATE OF title, body, visibility, moderation_revision ON community_post
WHEN (
    NEW.title IS NOT OLD.title
    OR NEW.body IS NOT OLD.body
    OR NEW.visibility <> OLD.visibility
    OR NEW.moderation_revision <> OLD.moderation_revision
  )
  AND NOT EXISTS (
    SELECT 1 FROM community_post_revision AS revision
    WHERE revision.post_id = NEW.id
      AND revision.revision_number = NEW.moderation_revision
      AND revision.title = NEW.title
      AND revision.body = NEW.body
      AND revision.visibility = NEW.visibility
  )
BEGIN
  SELECT RAISE(ABORT, 'post content updates require a matching immutable revision');
END;

CREATE TRIGGER community_post_state_event_immutable_before_update
BEFORE UPDATE ON community_post_state_event
BEGIN
  SELECT RAISE(ABORT, 'post state events are immutable');
END;

CREATE TRIGGER community_post_state_event_immutable_before_delete
BEFORE DELETE ON community_post_state_event
BEGIN
  SELECT RAISE(ABORT, 'post state events cannot be deleted');
END;

CREATE TRIGGER community_post_no_hard_delete
BEFORE DELETE ON community_post
BEGIN
  SELECT RAISE(ABORT, 'posts must be soft deleted');
END;

CREATE TRIGGER community_comment_revision_owner_before_insert
BEFORE INSERT ON community_comment_revision
WHEN NOT EXISTS (
  SELECT 1 FROM community_comment
  WHERE id = NEW.comment_id AND author_id = NEW.editor_user_id
)
BEGIN
  SELECT RAISE(ABORT, 'comment revisions must be authored by the comment owner');
END;

CREATE TRIGGER community_comment_revision_sequence_before_insert
BEFORE INSERT ON community_comment_revision
WHEN NEW.source_kind <> 'migration_snapshot'
  AND NEW.revision_number <> COALESCE(
    (SELECT max(revision_number) + 1 FROM community_comment_revision WHERE comment_id = NEW.comment_id),
    1
  )
BEGIN
  SELECT RAISE(ABORT, 'comment revisions must be sequential');
END;

CREATE TRIGGER community_comment_revision_immutable_before_update
BEFORE UPDATE ON community_comment_revision
BEGIN
  SELECT RAISE(ABORT, 'comment revisions are immutable');
END;

CREATE TRIGGER community_comment_revision_immutable_before_delete
BEFORE DELETE ON community_comment_revision
BEGIN
  SELECT RAISE(ABORT, 'comment revisions cannot be deleted');
END;

CREATE TRIGGER community_comment_content_revision_before_update
BEFORE UPDATE OF body, moderation_revision ON community_comment
WHEN (NEW.body IS NOT OLD.body OR NEW.moderation_revision <> OLD.moderation_revision)
  AND NOT EXISTS (
    SELECT 1 FROM community_comment_revision AS revision
    WHERE revision.comment_id = NEW.id
      AND revision.revision_number = NEW.moderation_revision
      AND revision.body = NEW.body
  )
BEGIN
  SELECT RAISE(ABORT, 'comment content updates require a matching immutable revision');
END;

CREATE TRIGGER community_comment_state_event_immutable_before_update
BEFORE UPDATE ON community_comment_state_event
BEGIN
  SELECT RAISE(ABORT, 'comment state events are immutable');
END;

CREATE TRIGGER community_comment_state_event_immutable_before_delete
BEFORE DELETE ON community_comment_state_event
BEGIN
  SELECT RAISE(ABORT, 'comment state events cannot be deleted');
END;

CREATE TRIGGER community_comment_no_hard_delete
BEFORE DELETE ON community_comment
BEGIN
  SELECT RAISE(ABORT, 'comments must be soft deleted');
END;

CREATE TRIGGER community_comment_reaction_comment_immutable
BEFORE UPDATE OF comment_id ON community_comment_reaction
WHEN NEW.comment_id <> OLD.comment_id
BEGIN
  SELECT RAISE(ABORT, 'comment reaction comment_id is immutable');
END;

CREATE TRIGGER community_comment_reaction_after_insert
AFTER INSERT ON community_comment_reaction
WHEN NEW.kind = 'like'
BEGIN
  UPDATE community_comment SET like_count = like_count + 1 WHERE id = NEW.comment_id;
END;

CREATE TRIGGER community_comment_reaction_after_delete
AFTER DELETE ON community_comment_reaction
WHEN OLD.kind = 'like'
BEGIN
  UPDATE community_comment SET like_count = max(0, like_count - 1) WHERE id = OLD.comment_id;
END;

CREATE TRIGGER community_bookmark_after_insert
AFTER INSERT ON community_bookmark
BEGIN
  UPDATE community_post SET bookmark_count = bookmark_count + 1 WHERE id = NEW.post_id;
END;

CREATE TRIGGER community_bookmark_after_delete
AFTER DELETE ON community_bookmark
BEGIN
  UPDATE community_post SET bookmark_count = max(0, bookmark_count - 1) WHERE id = OLD.post_id;
END;

CREATE TRIGGER community_user_follow_block_before_insert
BEFORE INSERT ON community_user_follow
WHEN EXISTS (
  SELECT 1 FROM community_user_block
  WHERE (blocker_user_id = NEW.follower_user_id AND blocked_user_id = NEW.followed_user_id)
     OR (blocker_user_id = NEW.followed_user_id AND blocked_user_id = NEW.follower_user_id)
)
BEGIN
  SELECT RAISE(ABORT, 'blocked users cannot follow each other');
END;

CREATE TRIGGER community_user_block_after_insert
AFTER INSERT ON community_user_block
BEGIN
  DELETE FROM community_user_follow
  WHERE (follower_user_id = NEW.blocker_user_id AND followed_user_id = NEW.blocked_user_id)
     OR (follower_user_id = NEW.blocked_user_id AND followed_user_id = NEW.blocker_user_id);
END;

CREATE TRIGGER community_user_restriction_event_immutable_before_update
BEFORE UPDATE ON community_user_restriction_event
BEGIN
  SELECT RAISE(ABORT, 'restriction events are immutable');
END;

CREATE TRIGGER community_user_restriction_event_immutable_before_delete
BEFORE DELETE ON community_user_restriction_event
BEGIN
  SELECT RAISE(ABORT, 'restriction events cannot be deleted');
END;

CREATE TABLE community_media_job (
  attachment_id TEXT PRIMARY KEY NOT NULL REFERENCES community_attachment(id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','processing','ready','failed')),
  progress REAL NOT NULL DEFAULT 0 CHECK(progress >= 0 AND progress <= 1),
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_token TEXT,
  lease_until INTEGER,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX community_media_job_pending_idx ON community_media_job(state,lease_until,updated_at);

CREATE TABLE community_attachment_variant (
  attachment_id TEXT NOT NULL REFERENCES community_attachment(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('thumb','poster','media','moderation')),
  object_key TEXT NOT NULL UNIQUE,
  media_type TEXT NOT NULL CHECK(media_type IN ('image/jpeg','image/png','image/webp','video/mp4')),
  byte_size INTEGER NOT NULL CHECK(byte_size > 0),
  width INTEGER NOT NULL CHECK(width > 0),
  height INTEGER NOT NULL CHECK(height > 0),
  duration_seconds REAL,
  sha256 TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(attachment_id,kind)
);

-- Administrator analytics indexes over existing records; no new data collection.
CREATE INDEX IF NOT EXISTS admin_operation_target_time_idx ON admin_operation(target_kind,target_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS community_post_created_time_idx ON community_post(created_at,id);
CREATE INDEX IF NOT EXISTS community_comment_created_time_idx ON community_comment(created_at,id);
CREATE INDEX IF NOT EXISTS community_attachment_created_time_idx ON community_attachment(created_at,id);
CREATE INDEX IF NOT EXISTS community_moderation_job_created_time_idx ON community_moderation_job(created_at,id);
CREATE INDEX IF NOT EXISTS community_moderation_event_created_time_idx ON community_moderation_event(created_at,id);
CREATE INDEX IF NOT EXISTS community_moderation_case_completed_time_idx ON community_moderation_case(completed_at,id);
CREATE INDEX IF NOT EXISTS community_user_last_visit_country_time_idx ON community_user_last_visit(ip_country_code,visited_at,user_id);

CREATE TABLE community_forum_audit (
 id TEXT PRIMARY KEY NOT NULL,
 actor_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
 action TEXT NOT NULL CHECK(action IN ('forum_create','forum_edit','post_move','forum_group_create','forum_group_edit','tag_group_create','tag_group_edit','tag_create','tag_edit')),
 target_id TEXT NOT NULL,
 post_id TEXT REFERENCES community_post(id) ON DELETE RESTRICT,
 before_json TEXT NOT NULL CHECK(json_valid(before_json) AND json_type(before_json)='object'),
 after_json TEXT NOT NULL CHECK(json_valid(after_json) AND json_type(after_json)='object'),
 reason_code TEXT CHECK(reason_code IS NULL OR length(reason_code) BETWEEN 1 AND 80),
 created_at INTEGER NOT NULL
);
CREATE INDEX community_forum_audit_target_idx ON community_forum_audit(target_id,created_at DESC,id DESC);
CREATE TRIGGER community_forum_audit_immutable_update BEFORE UPDATE ON community_forum_audit BEGIN SELECT RAISE(ABORT,'forum audit immutable'); END;
CREATE TRIGGER community_forum_audit_immutable_delete BEFORE DELETE ON community_forum_audit BEGIN SELECT RAISE(ABORT,'forum audit immutable'); END;
CREATE TRIGGER community_post_forum_default_after_insert AFTER INSERT ON community_post WHEN NEW.forum_id IS NULL BEGIN UPDATE community_post SET forum_id=(SELECT id FROM community_forum WHERE default_purpose='general') WHERE id=NEW.id; SELECT RAISE(ABORT,'default forum required') WHERE (SELECT forum_id FROM community_post WHERE id=NEW.id) IS NULL; END;
CREATE TRIGGER community_post_forum_required_update BEFORE UPDATE OF forum_id ON community_post WHEN NEW.forum_id IS NULL BEGIN SELECT RAISE(ABORT,'forum required'); END;

CREATE UNIQUE INDEX community_comment_floor_idx ON community_comment(post_id,floor_number);
CREATE TRIGGER community_comment_floor_allocate AFTER INSERT ON community_comment WHEN NEW.floor_number IS NULL BEGIN UPDATE community_comment SET floor_number=( SELECT COALESCE(MAX(floor_number),0)+1 FROM community_comment WHERE post_id=NEW.post_id AND id<>NEW.id ) WHERE id=NEW.id; END;
CREATE TRIGGER community_comment_floor_server_insert BEFORE INSERT ON community_comment WHEN NEW.floor_number IS NOT NULL BEGIN SELECT RAISE(ABORT,'comment floors are server allocated'); END;
CREATE TRIGGER community_comment_floor_immutable BEFORE UPDATE OF floor_number,post_id ON community_comment WHEN (OLD.floor_number IS NOT NULL AND NEW.floor_number IS NOT OLD.floor_number) OR NEW.post_id<>OLD.post_id BEGIN SELECT RAISE(ABORT,'comment floor and thread are immutable'); END;

CREATE TABLE community_entity_thread (
  entity_type TEXT NOT NULL CHECK(length(entity_type) BETWEEN 1 AND 64),
  original_id TEXT NOT NULL CHECK(length(original_id) BETWEEN 1 AND 512),
  post_id TEXT NOT NULL UNIQUE REFERENCES community_post(id) ON DELETE RESTRICT,
  created_at INTEGER NOT NULL CHECK(created_at>=0),
  PRIMARY KEY(entity_type,original_id)
);
CREATE TRIGGER community_entity_thread_identity_immutable BEFORE UPDATE ON community_entity_thread BEGIN SELECT RAISE(ABORT,'entity thread identity is immutable'); END;
CREATE TRIGGER community_entity_thread_retained BEFORE DELETE ON community_entity_thread BEGIN SELECT RAISE(ABORT,'entity threads are retained'); END;
CREATE TRIGGER community_entity_thread_no_attachment BEFORE INSERT ON community_post_attachment WHEN EXISTS(SELECT 1 FROM community_entity_thread WHERE post_id=NEW.post_id) BEGIN SELECT RAISE(ABORT,'entity comments cannot attach files'); END;

CREATE TABLE community_forum_purpose (
  purpose TEXT PRIMARY KEY NOT NULL CHECK(length(purpose) BETWEEN 1 AND 64),
  forum_id TEXT NOT NULL REFERENCES community_forum(id) ON DELETE RESTRICT,
  updated_at INTEGER NOT NULL CHECK(updated_at>=0)
);
INSERT INTO community_forum_purpose(purpose,forum_id,updated_at)
  SELECT default_purpose,id,updated_at FROM community_forum WHERE default_purpose IS NOT NULL;

CREATE TRIGGER community_forum_purpose_legacy_insert AFTER INSERT ON community_forum WHEN NEW.default_purpose IS NOT NULL BEGIN INSERT INTO community_forum_purpose(purpose,forum_id,updated_at) VALUES(NEW.default_purpose,NEW.id,NEW.updated_at) ON CONFLICT(purpose) DO UPDATE SET forum_id=excluded.forum_id,updated_at=excluded.updated_at; END;
CREATE TRIGGER community_forum_purpose_legacy_update AFTER UPDATE OF default_purpose ON community_forum BEGIN DELETE FROM community_forum_purpose WHERE purpose=OLD.default_purpose AND forum_id=OLD.id; INSERT INTO community_forum_purpose(purpose,forum_id,updated_at) SELECT NEW.default_purpose,NEW.id,NEW.updated_at WHERE NEW.default_purpose IS NOT NULL ON CONFLICT(purpose) DO UPDATE SET forum_id=excluded.forum_id,updated_at=excluded.updated_at; END;

INSERT INTO community_forum(id,slug,group_id,names_json,descriptions_json,icon,sort_order,enabled,
  read_permission,post_permission,reply_permission,manage_permission,default_purpose,version,created_at,updated_at)
VALUES('20000000-0000-4000-8000-000000000014','entity-comments',NULL,
  '{"ja":"詳細コメント","en":"Detail comments","zh-TW":"詳情評論","zh-CN":"详情评论","ko":"상세 댓글"}',
  '{"ja":"各項目についてのコメント。","en":"Comments about catalogue entries.","zh-TW":"討論各項目內容。","zh-CN":"讨论各项目内容。","ko":"각 항목에 대한 이야기입니다."}',
  'comment',140,1,'public','verified','verified','admin',NULL,1,0,0);
INSERT INTO community_forum_purpose VALUES('entity-comments','20000000-0000-4000-8000-000000000014',0);

INSERT INTO resource_server
  (slug, display_name, region, status, resource_prefix, version,
   created_at, updated_at, created_by, updated_by)
VALUES ('intl-test', 'Intl Test', 'global', 'active', 'servers/intl-test', 1, 0, 0, NULL, NULL);

CREATE TABLE IF NOT EXISTS site_setting (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  show_test_server_content INTEGER NOT NULL DEFAULT 1 CHECK (show_test_server_content IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO site_setting (id, show_test_server_content, version, updated_at)
VALUES (1, 1, 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000);

-- Community playlists: a member's ordered list of songs from either game.
-- Tracks are references (provider, server, musicId) resolved against the
-- catalogues on read, so a playlist never copies catalogue data.
CREATE TABLE IF NOT EXISTS community_playlist (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 60),
  description TEXT CHECK (description IS NULL OR length(description) <= 1000),
  cover_kind TEXT NOT NULL DEFAULT 'auto' CHECK (cover_kind IN ('auto', 'song', 'upload')),
  cover_song TEXT CHECK (cover_song IS NULL OR length(cover_song) <= 80),
  cover_attachment_id TEXT REFERENCES community_attachment(id) ON DELETE SET NULL,
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private')),
  track_count INTEGER NOT NULL DEFAULT 0 CHECK (track_count BETWEEN 0 AND 500),
  like_count INTEGER NOT NULL DEFAULT 0 CHECK (like_count >= 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  published_at INTEGER,
  deleted_at INTEGER,
  CHECK (updated_at >= created_at),
  CHECK (cover_kind <> 'song' OR cover_song IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS community_playlist_owner_idx
  ON community_playlist (owner_id, deleted_at, updated_at DESC);
CREATE INDEX IF NOT EXISTS community_playlist_public_new_idx
  ON community_playlist (visibility, deleted_at, published_at DESC);
CREATE INDEX IF NOT EXISTS community_playlist_public_popular_idx
  ON community_playlist (visibility, deleted_at, like_count DESC, published_at DESC);
CREATE INDEX IF NOT EXISTS community_playlist_cover_idx
  ON community_playlist (cover_attachment_id) WHERE cover_attachment_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS community_playlist_track (
  playlist_id TEXT NOT NULL REFERENCES community_playlist(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 499),
  provider TEXT NOT NULL CHECK (provider IN ('our-notes', 'bestdori')),
  server TEXT NOT NULL CHECK (length(server) BETWEEN 1 AND 16),
  music_id TEXT NOT NULL CHECK (length(music_id) BETWEEN 1 AND 24),
  added_at INTEGER NOT NULL,
  PRIMARY KEY (playlist_id, position),
  UNIQUE (playlist_id, provider, server, music_id)
);

CREATE TABLE IF NOT EXISTS community_playlist_like (
  playlist_id TEXT NOT NULL REFERENCES community_playlist(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (playlist_id, user_id)
);

CREATE INDEX IF NOT EXISTS community_playlist_like_user_idx
  ON community_playlist_like (user_id, created_at DESC);

-- The Haneoka app's sign-in handoff: one-time codes bound to a PKCE challenge.
CREATE TABLE IF NOT EXISTS app_auth_code (
  code_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  challenge TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS app_auth_code_expires_idx ON app_auth_code(expires_at);

CREATE TABLE IF NOT EXISTS game_event_ranking_history (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=64),
  region TEXT NOT NULL CHECK(region IN ('jp','tw','en','kr')),
  event_id TEXT NOT NULL,
  challenge_id TEXT NOT NULL DEFAULT '',
  record_kind TEXT NOT NULL CHECK(record_kind IN ('snapshot','tier-history')),
  source_url TEXT NOT NULL,
  source_sha256 TEXT NOT NULL CHECK(length(source_sha256)=64),
  first_source_at_ms INTEGER,
  last_source_at_ms INTEGER,
  last_server_time_ms INTEGER,
  first_observed_at_ms INTEGER NOT NULL,
  last_observed_at_ms INTEGER NOT NULL,
  rows_json TEXT NOT NULL,
  payload_gzip BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS game_event_ranking_history_event_idx
  ON game_event_ranking_history(region,event_id,challenge_id,record_kind,last_source_at_ms DESC,last_observed_at_ms DESC);
CREATE TABLE IF NOT EXISTS game_event_ranking_collection (
  region TEXT PRIMARY KEY NOT NULL CHECK(region IN ('jp','tw','en','kr')),
  last_polled_at_ms INTEGER NOT NULL,
  lease_until_ms INTEGER NOT NULL,
  finalized_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS account_gacha_history (
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  account_key TEXT NOT NULL CHECK (length(account_key) = 64 AND account_key NOT GLOB '*[^a-f0-9]*'),
  server TEXT NOT NULL CHECK (server IN ('jp', 'global-hmt', 'global-en', 'global-kr')),
  history_json TEXT NOT NULL CHECK (
    json_valid(history_json)
    AND json_type(history_json) = 'object'
    AND COALESCE(json_extract(history_json, '$.schema'), '') = 'haneoka-gacha-cloud-v1'
    AND COALESCE(json_type(history_json, '$.histories'), '') = 'array'
    AND length(CAST(history_json AS BLOB)) <= 1048576
  ),
  revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  refresh_requested INTEGER NOT NULL DEFAULT 0 CHECK (refresh_requested BETWEEN 0 AND 9007199254740991),
  refresh_completed INTEGER NOT NULL DEFAULT 0 CHECK (refresh_completed BETWEEN 0 AND refresh_requested),
  PRIMARY KEY (user_id, account_key)
);

CREATE TRIGGER IF NOT EXISTS account_gacha_history_after_profile_delete
AFTER UPDATE OF status ON community_profile
WHEN NEW.status = 'deleted'
BEGIN
  DELETE FROM account_gacha_history WHERE user_id = NEW.user_id;
END;

ALTER TABLE community_profile ADD COLUMN member_tier TEXT NOT NULL DEFAULT 'member'
  CHECK (member_tier IN ('member', 'regular', 'trusted', 'contributor'));
ALTER TABLE site_setting ADD COLUMN test_content_roles TEXT NOT NULL DEFAULT '["admin"]'
  CHECK (json_valid(test_content_roles) AND json_type(test_content_roles) = 'array');
CREATE TABLE community_group_event (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  from_group TEXT NOT NULL CHECK (from_group IN ('member', 'regular', 'trusted', 'contributor', 'moderator', 'admin')),
  to_group TEXT NOT NULL CHECK (to_group IN ('member', 'regular', 'trusted', 'contributor', 'moderator', 'admin')),
  actor_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  reason_code TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  CHECK (from_group <> to_group)
);
CREATE INDEX community_group_event_user_idx ON community_group_event(user_id, created_at);

INSERT OR IGNORE INTO resource_server
  (slug, display_name, region, status, resource_prefix, version, created_at, updated_at, created_by, updated_by)
VALUES
  ('jp-test-01', 'JP Test 01', 'jp', 'draft', 'servers/jp-test-01', 1, 0, 0, NULL, NULL),
  ('jp-test-02', 'JP Test 02', 'jp', 'draft', 'servers/jp-test-02', 1, 0, 0, NULL, NULL),
  ('jp-test-03', 'JP Test 03', 'jp', 'draft', 'servers/jp-test-03', 1, 0, 0, NULL, NULL);

INSERT OR IGNORE INTO resource_server
  (slug, display_name, region, status, resource_prefix, version, created_at, updated_at, created_by, updated_by)
VALUES
  ('jp-test-04', 'JP Test 04', 'jp', 'draft', 'servers/jp-test-04', 1, 0, 0, NULL, NULL),
  ('jp-test-05', 'JP Test 05', 'jp', 'draft', 'servers/jp-test-05', 1, 0, 0, NULL, NULL),
  ('jp-test-06', 'JP Test 06', 'jp', 'draft', 'servers/jp-test-06', 1, 0, 0, NULL, NULL);

CREATE TABLE IF NOT EXISTS community_chart (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  head INTEGER NOT NULL DEFAULT 0 CHECK (head >= 0),
  version INTEGER NOT NULL DEFAULT 0 CHECK (version >= 0),
  published_revision INTEGER,
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'unlisted')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS community_chart_owner_idx ON community_chart(owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS community_chart_public_idx ON community_chart(visibility, updated_at DESC) WHERE deleted_at IS NULL AND published_revision IS NOT NULL;
CREATE TABLE IF NOT EXISTS community_chart_audio (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  object_key TEXT NOT NULL UNIQUE,
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  byte_size INTEGER NOT NULL CHECK (byte_size BETWEEN 44 AND 67108864),
  duration REAL NOT NULL CHECK (duration > 0 AND duration <= 600),
  created_at INTEGER NOT NULL,
  UNIQUE(owner_id, sha256)
);
CREATE TABLE IF NOT EXISTS community_chart_revision (
  chart_id TEXT NOT NULL REFERENCES community_chart(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 0),
  request_id TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  artist TEXT NOT NULL,
  charter TEXT NOT NULL,
  difficulty TEXT NOT NULL,
  level TEXT NOT NULL,
  summary TEXT NOT NULL,
  audio_json TEXT NOT NULL,
  cover_json TEXT NOT NULL,
  audio_url TEXT NOT NULL,
  cover_url TEXT NOT NULL,
  audio_upload_id TEXT REFERENCES community_chart_audio(id) ON DELETE RESTRICT,
  cover_attachment_id TEXT REFERENCES community_attachment(id) ON DELETE RESTRICT,
  remix INTEGER NOT NULL CHECK (remix IN (0, 1)),
  upstream_id TEXT REFERENCES community_chart(id) ON DELETE RESTRICT,
  data_key TEXT,
  data_hash TEXT,
  created_at INTEGER NOT NULL,
  published_at INTEGER,
  PRIMARY KEY(chart_id, revision),
  UNIQUE(chart_id, request_id)
);
CREATE INDEX IF NOT EXISTS community_chart_revision_audio_idx ON community_chart_revision(audio_upload_id);
CREATE INDEX IF NOT EXISTS community_chart_revision_cover_idx ON community_chart_revision(cover_attachment_id);
CREATE TABLE IF NOT EXISTS community_chart_like (
  chart_id TEXT NOT NULL REFERENCES community_chart(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(chart_id, user_id)
);
CREATE TABLE IF NOT EXISTS community_chart_gc (
  object_key TEXT PRIMARY KEY NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS community_chart_discussion_state (
  chart_id TEXT PRIMARY KEY NOT NULL REFERENCES community_chart(id) ON DELETE CASCADE,
  post_id TEXT NOT NULL REFERENCES community_post(id) ON DELETE RESTRICT,
  hidden_version INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS community_chart_discussion_visibility
AFTER UPDATE OF published_revision, deleted_at ON community_chart
BEGIN
  INSERT OR IGNORE INTO community_chart_discussion_state(chart_id,post_id,hidden_version)
  SELECT NEW.id,p.id,p.version + 1 FROM community_entity_thread et JOIN community_post p ON p.id = et.post_id
  WHERE et.entity_type = 'community-charts' AND et.original_id = NEW.id AND p.status = 'published'
    AND (NEW.published_revision IS NULL OR NEW.deleted_at IS NOT NULL);
  UPDATE community_post SET status = 'hidden', version = version + 1
  WHERE id IN (SELECT post_id FROM community_chart_discussion_state WHERE chart_id = NEW.id)
    AND status = 'published' AND (NEW.published_revision IS NULL OR NEW.deleted_at IS NOT NULL);
  UPDATE community_post SET status = 'published', version = version + 1
  WHERE id IN (SELECT post_id FROM community_chart_discussion_state WHERE chart_id = NEW.id AND hidden_version = community_post.version)
    AND status = 'hidden' AND moderation_status = 'allow' AND deleted_at IS NULL AND archived_at IS NULL
    AND NEW.published_revision IS NOT NULL AND NEW.deleted_at IS NULL;
  DELETE FROM community_chart_discussion_state WHERE chart_id = NEW.id AND NEW.published_revision IS NOT NULL AND NEW.deleted_at IS NULL;
END;

CREATE TABLE IF NOT EXISTS community_chart_analysis (
  chart_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  model_version TEXT NOT NULL,
  analysis_json TEXT NOT NULL CHECK (json_valid(analysis_json)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (chart_id, revision, model_version),
  FOREIGN KEY (chart_id, revision) REFERENCES community_chart_revision(chart_id, revision) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS community_chart_media_asset (
  hash TEXT PRIMARY KEY NOT NULL CHECK (length(hash) = 64),
  object_key TEXT NOT NULL UNIQUE,
  media_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size > 0 AND byte_size <= 67108864),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS community_chart_revision_media (
  chart_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('audio', 'cover')),
  asset_hash TEXT NOT NULL REFERENCES community_chart_media_asset(hash) ON DELETE RESTRICT,
  PRIMARY KEY (chart_id, revision, kind),
  FOREIGN KEY (chart_id, revision) REFERENCES community_chart_revision(chart_id, revision) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS community_chart_revision_media_asset_idx ON community_chart_revision_media(asset_hash);
CREATE TABLE IF NOT EXISTS community_chart_media_origin (
  reference_key TEXT PRIMARY KEY NOT NULL,
  asset_hash TEXT NOT NULL REFERENCES community_chart_media_asset(hash) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS official_ranking_catalogs (
  region TEXT PRIMARY KEY CHECK (region IN ('jp', 'tw', 'en', 'kr')),
  highest_event_id TEXT NOT NULL,
  event_identity TEXT NOT NULL,
  observed_at_ms INTEGER NOT NULL,
  payload_key TEXT NOT NULL,
  payload_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS official_ranking_observations (
  cursor INTEGER PRIMARY KEY AUTOINCREMENT,
  region TEXT NOT NULL CHECK (region IN ('jp', 'tw', 'en', 'kr')),
  snapshot_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  board_kind TEXT NOT NULL CHECK (board_kind IN ('challenge', 'total')),
  challenge_id TEXT NOT NULL,
  observed_at_ms INTEGER NOT NULL,
  payload_key TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  error TEXT,
  UNIQUE (region, snapshot_id),
  CHECK ((board_kind = 'total' AND challenge_id = '') OR (board_kind = 'challenge' AND challenge_id <> ''))
);

CREATE INDEX IF NOT EXISTS official_ranking_latest
  ON official_ranking_observations (region, event_id, board_kind, challenge_id, observed_at_ms DESC, cursor DESC)
  WHERE error IS NULL;
CREATE INDEX IF NOT EXISTS official_ranking_history
  ON official_ranking_observations (region, event_id, board_kind, challenge_id, cursor);
CREATE INDEX IF NOT EXISTS official_ranking_failures
  ON official_ranking_observations (region, event_id, board_kind, challenge_id, observed_at_ms, cursor)
  WHERE error IS NOT NULL;

CREATE TABLE IF NOT EXISTS official_ranking_board_status (
  region TEXT NOT NULL CHECK (region IN ('jp', 'tw', 'en', 'kr')),
  event_id TEXT NOT NULL,
  board_kind TEXT NOT NULL CHECK (board_kind IN ('challenge', 'total')),
  challenge_id TEXT NOT NULL,
  last_attempt_ms INTEGER NOT NULL,
  last_success_ms INTEGER,
  last_success_cursor INTEGER,
  last_cursor INTEGER NOT NULL,
  consecutive_failures INTEGER NOT NULL,
  PRIMARY KEY (region, event_id, board_kind, challenge_id)
);

CREATE TABLE IF NOT EXISTS official_arena_ranking_observations (
  cursor INTEGER PRIMARY KEY AUTOINCREMENT,
  region TEXT NOT NULL CHECK (region IN ('jp', 'tw', 'en', 'kr')),
  snapshot_id TEXT NOT NULL,
  season_id TEXT NOT NULL,
  band_id TEXT NOT NULL,
  start_rank INTEGER NOT NULL CHECK (start_rank >= 1),
  end_rank INTEGER NOT NULL,
  max_rank INTEGER,
  observed_at_ms INTEGER NOT NULL,
  payload_key TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  error TEXT,
  UNIQUE (region, snapshot_id),
  CHECK (end_rank >= start_rank AND end_rank - start_rank < 100)
);

CREATE INDEX IF NOT EXISTS official_arena_ranking_latest
  ON official_arena_ranking_observations (region, season_id, band_id, start_rank, observed_at_ms DESC, cursor DESC)
  WHERE error IS NULL;
CREATE TABLE IF NOT EXISTS official_arena_population_observations (
  cursor INTEGER PRIMARY KEY AUTOINCREMENT,
  region TEXT NOT NULL CHECK (region IN ('jp', 'tw', 'en', 'kr')),
  snapshot_id TEXT NOT NULL,
  season_id TEXT NOT NULL,
  band_id TEXT NOT NULL,
  max_rank INTEGER NOT NULL CHECK (max_rank >= 0),
  observed_at_ms INTEGER NOT NULL,
  payload_key TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  UNIQUE (region, snapshot_id)
);

CREATE INDEX IF NOT EXISTS official_arena_population_latest
  ON official_arena_population_observations (region, season_id, band_id, observed_at_ms DESC, cursor DESC);

CREATE INDEX IF NOT EXISTS official_arena_board_latest
  ON official_arena_ranking_observations (region, season_id, band_id, observed_at_ms DESC, cursor DESC)
  WHERE error IS NULL;

CREATE TABLE IF NOT EXISTS official_arena_window_metadata (
  region TEXT NOT NULL CHECK (region IN ('jp', 'tw', 'en', 'kr')),
  season_id TEXT NOT NULL,
  band_id TEXT NOT NULL,
  start_rank INTEGER NOT NULL,
  end_rank INTEGER NOT NULL,
  max_rank INTEGER,
  player_count INTEGER NOT NULL CHECK (player_count BETWEEN 0 AND 100),
  profile_index TEXT NOT NULL,
  snapshot_id TEXT NOT NULL,
  observed_at_ms INTEGER NOT NULL,
  payload_key TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  PRIMARY KEY (region, season_id, band_id, start_rank)
);

-- 0043: seeded forums carried a filler description; an empty object shows none.
UPDATE community_forum SET descriptions_json = '{}' WHERE descriptions_json = '{"ja":"この板の話題を投稿できます。","en":"Discuss this topic here.","zh-TW":"在此討論這個主題。","zh-CN":"在此讨论这个主题。","ko":"이 주제를 이야기하세요."}';

-- 0044: profiles and song rankings read through the official account pool.
CREATE TABLE IF NOT EXISTS official_player_profiles (
  region TEXT NOT NULL CHECK (region IN ('jp', 'tw', 'en', 'kr')),
  profile_id TEXT NOT NULL,
  found INTEGER NOT NULL DEFAULT 1,
  profile_json TEXT,
  total_favorite TEXT,
  observed_at_ms INTEGER NOT NULL,
  PRIMARY KEY (region, profile_id)
);

CREATE TABLE IF NOT EXISTS official_song_rankings (
  region TEXT NOT NULL CHECK (region IN ('jp', 'tw', 'en', 'kr')),
  music_id TEXT NOT NULL,
  payload_key TEXT NOT NULL,
  observed_at_ms INTEGER NOT NULL,
  PRIMARY KEY (region, music_id)
);

-- 0045: catalogue full-text search, rebuilt when a release changes.
CREATE TABLE IF NOT EXISTS catalog_search_releases (
  server TEXT PRIMARY KEY CHECK (server IN ('jp', 'intl')),
  release_id TEXT NOT NULL,
  indexed_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS catalog_search_documents (
  rowid INTEGER PRIMARY KEY,
  server TEXT NOT NULL CHECK (server IN ('jp', 'intl')),
  release_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  section TEXT NOT NULL,
  path TEXT NOT NULL,
  image TEXT,
  titles_json TEXT NOT NULL,
  texts_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS catalog_search_documents_release_idx ON catalog_search_documents (server, release_id);

CREATE VIRTUAL TABLE IF NOT EXISTS catalog_search_fts USING fts5(title, body, tokenize = 'unicode61 remove_diacritics 2');

CREATE TABLE IF NOT EXISTS account_api_token (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 64),
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_used_at INTEGER
);

CREATE INDEX IF NOT EXISTS account_api_token_user_idx ON account_api_token (user_id, expires_at);

CREATE TRIGGER IF NOT EXISTS account_api_token_after_profile_delete
AFTER UPDATE OF status ON community_profile
WHEN NEW.status = 'deleted'
BEGIN
  DELETE FROM account_api_token WHERE user_id = NEW.user_id;
END;

CREATE TABLE IF NOT EXISTS account_api_token_scope (
  token_id TEXT NOT NULL REFERENCES account_api_token(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('profile:read', 'games:read', 'team:read', 'team:write', 'gacha:read')),
  PRIMARY KEY (token_id, scope)
);

CREATE TABLE IF NOT EXISTS account_api_token_event (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  token_name TEXT NOT NULL,
  server TEXT NOT NULL,
  changed INTEGER NOT NULL CHECK (changed > 0),
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS account_api_token_event_user_idx ON account_api_token_event (user_id, id DESC);

CREATE TRIGGER IF NOT EXISTS account_api_token_event_after_profile_delete
AFTER UPDATE OF status ON community_profile
WHEN NEW.status = 'deleted'
BEGIN
  DELETE FROM account_api_token_event WHERE user_id = NEW.user_id;
END;

CREATE TABLE IF NOT EXISTS kofi_payment (
  message_id TEXT PRIMARY KEY,
  supporter TEXT NOT NULL,
  from_name TEXT NOT NULL,
  is_public INTEGER NOT NULL CHECK (is_public IN (0, 1)),
  type TEXT NOT NULL,
  amount REAL NOT NULL,
  currency TEXT NOT NULL,
  tier_name TEXT,
  is_subscription INTEGER NOT NULL CHECK (is_subscription IN (0, 1)),
  paid_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS kofi_payment_supporter_idx ON kofi_payment (supporter, paid_at DESC);
CREATE INDEX IF NOT EXISTS official_ranking_observed
  ON official_ranking_observations (observed_at_ms);
CREATE INDEX IF NOT EXISTS official_arena_ranking_observed
  ON official_arena_ranking_observations (observed_at_ms);
CREATE INDEX IF NOT EXISTS official_arena_population_observed
  ON official_arena_population_observations (observed_at_ms);
CREATE INDEX IF NOT EXISTS official_arena_window_snapshot
  ON official_arena_window_metadata (region, snapshot_id);
CREATE INDEX IF NOT EXISTS official_ranking_board_observed
  ON official_ranking_observations (region, event_id, board_kind, challenge_id, observed_at_ms, cursor);

-- 0052: event point boards in windows of 100.
CREATE TABLE IF NOT EXISTS official_event_window_observations (
  cursor INTEGER PRIMARY KEY AUTOINCREMENT,
  region TEXT NOT NULL CHECK (region IN ('jp', 'tw', 'en', 'kr')),
  snapshot_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  start_rank INTEGER NOT NULL CHECK (start_rank >= 1),
  end_rank INTEGER NOT NULL,
  max_rank INTEGER,
  observed_at_ms INTEGER NOT NULL,
  payload_key TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  error TEXT,
  UNIQUE (region, snapshot_id),
  CHECK (end_rank >= start_rank AND end_rank - start_rank < 100)
);
CREATE INDEX IF NOT EXISTS official_event_window_observed
  ON official_event_window_observations (observed_at_ms);
CREATE TABLE IF NOT EXISTS official_event_window_metadata (
  region TEXT NOT NULL CHECK (region IN ('jp', 'tw', 'en', 'kr')),
  event_id TEXT NOT NULL,
  start_rank INTEGER NOT NULL,
  end_rank INTEGER NOT NULL,
  max_rank INTEGER,
  player_count INTEGER NOT NULL CHECK (player_count BETWEEN 0 AND 100),
  profile_index TEXT NOT NULL,
  snapshot_id TEXT NOT NULL,
  observed_at_ms INTEGER NOT NULL,
  payload_key TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  PRIMARY KEY (region, event_id, start_rank)
);
CREATE INDEX IF NOT EXISTS official_event_window_snapshot
  ON official_event_window_metadata (region, snapshot_id);

CREATE TABLE IF NOT EXISTS official_ranking_daily (
  region TEXT NOT NULL CHECK (region IN ('jp', 'tw', 'en', 'kr')),
  board_key TEXT NOT NULL,
  day INTEGER NOT NULL,
  observed_at_ms INTEGER NOT NULL,
  snapshot_id TEXT NOT NULL,
  payload_key TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  PRIMARY KEY (region, board_key, day)
);
CREATE INDEX IF NOT EXISTS official_ranking_daily_payload
  ON official_ranking_daily (payload_key);

CREATE TABLE IF NOT EXISTS official_platform_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  label TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_box TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS official_platform_roles (
  account_id TEXT NOT NULL REFERENCES official_platform_accounts(id),
  region TEXT NOT NULL CHECK (region IN ('tw', 'en', 'kr')),
  status TEXT NOT NULL DEFAULT 'not_initialized',
  player_id TEXT,
  credential_box TEXT,
  last_verified_at_ms INTEGER,
  last_error_code TEXT,
  PRIMARY KEY (account_id, region)
);

CREATE TABLE IF NOT EXISTS official_ranking_finals (
  region TEXT NOT NULL,
  board_key TEXT NOT NULL,
  event_id TEXT NOT NULL,
  due_at_ms INTEGER NOT NULL,
  event_json TEXT NOT NULL,
  catalog_observed_at_ms INTEGER NOT NULL,
  last_dispatch_at_ms INTEGER NOT NULL DEFAULT 0,
  last_attempt_at_ms INTEGER NOT NULL DEFAULT 0,
  snapshot_id TEXT,
  observed_at_ms INTEGER,
  payload_key TEXT,
  payload_hash TEXT,
  PRIMARY KEY (region, board_key)
);
CREATE INDEX IF NOT EXISTS official_ranking_finals_pending
  ON official_ranking_finals (region, last_dispatch_at_ms, due_at_ms) WHERE snapshot_id IS NULL;
CREATE INDEX IF NOT EXISTS official_ranking_finals_payload ON official_ranking_finals (payload_key);

CREATE TABLE IF NOT EXISTS official_arena_finals (
  region TEXT NOT NULL,
  board_key TEXT NOT NULL,
  season_id TEXT NOT NULL,
  due_at_ms INTEGER NOT NULL,
  arena_json TEXT NOT NULL,
  catalog_observed_at_ms INTEGER NOT NULL,
  last_dispatch_at_ms INTEGER NOT NULL DEFAULT 0,
  last_attempt_at_ms INTEGER NOT NULL DEFAULT 0,
  progress_json TEXT,
  snapshot_id TEXT,
  observed_at_ms INTEGER,
  payload_key TEXT,
  payload_hash TEXT,
  PRIMARY KEY (region, board_key)
);
CREATE INDEX IF NOT EXISTS official_arena_finals_pending
  ON official_arena_finals (region, last_dispatch_at_ms, due_at_ms) WHERE snapshot_id IS NULL;
CREATE INDEX IF NOT EXISTS official_arena_finals_payload ON official_arena_finals (payload_key);
CREATE TABLE IF NOT EXISTS official_platform_login_jobs (
  account_id TEXT PRIMARY KEY NOT NULL REFERENCES official_platform_accounts(id),
  region TEXT NOT NULL CHECK (region IN ('tw', 'en', 'kr')),
  run_id TEXT NOT NULL UNIQUE,
  account_version INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed')),
  started_at_ms INTEGER NOT NULL,
  deadline_ms INTEGER NOT NULL,
  completed_at_ms INTEGER
);
CREATE TABLE IF NOT EXISTS official_platform_sdk_sessions (
  account_id TEXT PRIMARY KEY NOT NULL REFERENCES official_platform_accounts(id),
  profile_scope TEXT NOT NULL,
  session_box TEXT NOT NULL,
  stored_at_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS official_guest_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  label TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('queued','creating','created','verifying','ready','failed','uncertain')),
  run_id TEXT NOT NULL UNIQUE,
  deadline_ms INTEGER NOT NULL,
  player_id TEXT UNIQUE,
  profile_id TEXT,
  configuration_box TEXT,
  created_at_ms INTEGER NOT NULL,
  last_verified_at_ms INTEGER,
  last_error_code TEXT
);
CREATE TABLE IF NOT EXISTS official_guest_requests (
  guest_id TEXT PRIMARY KEY NOT NULL REFERENCES official_guest_accounts(id),
  run_id TEXT NOT NULL,
  request_box TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS official_platform_sdk_identities (
  account_id TEXT NOT NULL REFERENCES official_platform_accounts(id),
  identity_scope TEXT NOT NULL,
  sdk_uid TEXT NOT NULL,
  bound_at_ms INTEGER NOT NULL,
  PRIMARY KEY (account_id, identity_scope)
);
CREATE TABLE IF NOT EXISTS official_platform_sdk_owners (
  identity_scope TEXT NOT NULL,
  sdk_uid TEXT NOT NULL,
  account_id TEXT REFERENCES official_platform_accounts(id),
  bound_at_ms INTEGER NOT NULL,
  PRIMARY KEY (identity_scope, sdk_uid)
);

CREATE TRIGGER IF NOT EXISTS official_platform_sdk_owner_resolved
AFTER UPDATE OF account_id ON official_platform_sdk_owners
WHEN OLD.account_id IS NULL AND NEW.account_id IS NOT NULL
BEGIN
  UPDATE official_platform_accounts SET version=version+1 WHERE id IN (
    SELECT account_id FROM official_platform_sdk_identities
    WHERE identity_scope=NEW.identity_scope AND sdk_uid=NEW.sdk_uid
  );
  DELETE FROM official_platform_sdk_sessions WHERE account_id IN (
    SELECT account_id FROM official_platform_sdk_identities
    WHERE identity_scope=NEW.identity_scope AND sdk_uid=NEW.sdk_uid
  );
  UPDATE official_platform_roles SET credential_box=NULL,last_verified_at_ms=NULL,
    status=iif(account_id=NEW.account_id,iif(player_id IS NULL,'not_initialized','auth_required'),'failed'),
    last_error_code=iif(account_id=NEW.account_id,NULL,'duplicate_sdk_identity')
    WHERE account_id IN (SELECT account_id FROM official_platform_sdk_identities
      WHERE identity_scope=NEW.identity_scope AND sdk_uid=NEW.sdk_uid);
END;

CREATE TABLE IF NOT EXISTS official_observation_payload_gc (
  payload_key TEXT PRIMARY KEY NOT NULL,
  region TEXT NOT NULL,
  snapshot_id TEXT NOT NULL,
  queued_at_ms INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);
CREATE INDEX IF NOT EXISTS official_observation_payload_gc_due
  ON official_observation_payload_gc (queued_at_ms, payload_key);

CREATE TRIGGER IF NOT EXISTS official_ranking_observation_retired
AFTER DELETE ON official_ranking_observations
BEGIN
  INSERT INTO official_observation_payload_gc (payload_key, region, snapshot_id)
    VALUES (OLD.payload_key, OLD.region, OLD.snapshot_id) ON CONFLICT(payload_key) DO NOTHING;
END;
CREATE TRIGGER IF NOT EXISTS official_arena_observation_retired
AFTER DELETE ON official_arena_ranking_observations
BEGIN
  INSERT INTO official_observation_payload_gc (payload_key, region, snapshot_id)
    VALUES (OLD.payload_key, OLD.region, OLD.snapshot_id) ON CONFLICT(payload_key) DO NOTHING;
END;
CREATE TRIGGER IF NOT EXISTS official_event_window_retired
AFTER DELETE ON official_event_window_observations
BEGIN
  INSERT INTO official_observation_payload_gc (payload_key, region, snapshot_id)
    VALUES (OLD.payload_key, OLD.region, OLD.snapshot_id) ON CONFLICT(payload_key) DO NOTHING;
END;
CREATE TRIGGER IF NOT EXISTS official_arena_population_retired
AFTER DELETE ON official_arena_population_observations
BEGIN
  INSERT INTO official_observation_payload_gc (payload_key, region, snapshot_id)
    VALUES (OLD.payload_key, OLD.region, OLD.snapshot_id) ON CONFLICT(payload_key) DO NOTHING;
END;
CREATE TABLE IF NOT EXISTS official_collector_removed_players (
  region TEXT NOT NULL,
  player_id TEXT NOT NULL,
  PRIMARY KEY (region, player_id)
);
CREATE TABLE IF NOT EXISTS official_collector_removed_guests (
  id TEXT PRIMARY KEY NOT NULL
);
CREATE TRIGGER IF NOT EXISTS official_guest_account_removed
BEFORE DELETE ON official_guest_accounts
BEGIN
  INSERT OR IGNORE INTO official_collector_removed_guests (id) VALUES (OLD.id);
  INSERT OR IGNORE INTO official_collector_removed_players (region, player_id)
    SELECT 'jp', OLD.player_id WHERE OLD.player_id IS NOT NULL;
  DELETE FROM official_guest_requests WHERE guest_id=OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS official_platform_account_removed
BEFORE DELETE ON official_platform_accounts
BEGIN
  INSERT OR IGNORE INTO official_collector_removed_players (region, player_id)
    SELECT region, player_id FROM official_platform_roles
    WHERE account_id=OLD.id AND player_id IS NOT NULL;
  DELETE FROM official_platform_login_jobs WHERE account_id=OLD.id;
  DELETE FROM official_platform_sdk_sessions WHERE account_id=OLD.id;
  DELETE FROM official_platform_sdk_owners WHERE account_id=OLD.id;
  DELETE FROM official_platform_sdk_identities WHERE account_id=OLD.id;
  DELETE FROM official_platform_roles WHERE account_id=OLD.id;
END;
CREATE TABLE IF NOT EXISTS official_platform_login_batches (
  account_id TEXT PRIMARY KEY NOT NULL REFERENCES official_platform_accounts(id),
  batch_id TEXT NOT NULL UNIQUE,
  account_version INTEGER NOT NULL,
  deadline_ms INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS official_platform_login_batch_removed
BEFORE DELETE ON official_platform_accounts
BEGIN
  DELETE FROM official_platform_login_batches WHERE account_id=OLD.id;
END;
CREATE TABLE IF NOT EXISTS official_platform_devices (
  account_id TEXT PRIMARY KEY NOT NULL REFERENCES official_platform_accounts(id),
  device_id TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS official_platform_device_removed
BEFORE DELETE ON official_platform_accounts
BEGIN
  DELETE FROM official_platform_devices WHERE account_id=OLD.id;
END;

CREATE TABLE IF NOT EXISTS community_chart_impression (
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  chart_id TEXT NOT NULL REFERENCES community_chart(id) ON DELETE CASCADE,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  seen_count INTEGER NOT NULL DEFAULT 1 CHECK (seen_count >= 1),
  PRIMARY KEY (user_id, chart_id),
  CHECK (last_seen_at >= first_seen_at)
);

CREATE INDEX IF NOT EXISTS community_chart_impression_recent_idx
  ON community_chart_impression(user_id, last_seen_at DESC, chart_id);

CREATE TABLE IF NOT EXISTS official_observation_batches (
  payload_key TEXT PRIMARY KEY NOT NULL,
  region TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  byte_size INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS official_observation_batches_due
  ON official_observation_batches (region, created_at_ms);

CREATE TABLE IF NOT EXISTS official_observation_payloads (
  payload_key TEXT NOT NULL REFERENCES official_observation_batches(payload_key),
  payload_hash TEXT NOT NULL,
  body_json TEXT NOT NULL,
  PRIMARY KEY (payload_key, payload_hash)
);

CREATE INDEX IF NOT EXISTS official_ranking_observation_payload
  ON official_ranking_observations (payload_key);
CREATE INDEX IF NOT EXISTS official_arena_observation_payload
  ON official_arena_ranking_observations (payload_key);
CREATE INDEX IF NOT EXISTS official_event_window_payload
  ON official_event_window_observations (payload_key);
CREATE INDEX IF NOT EXISTS official_arena_population_payload
  ON official_arena_population_observations (payload_key);
CREATE INDEX IF NOT EXISTS official_ranking_daily_snapshot
  ON official_ranking_daily (region, snapshot_id);
CREATE INDEX IF NOT EXISTS official_ranking_final_snapshot
  ON official_ranking_finals (region, snapshot_id) WHERE snapshot_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS official_arena_final_snapshot
  ON official_arena_finals (region, snapshot_id) WHERE snapshot_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS community_story_blob (
  hash TEXT PRIMARY KEY NOT NULL CHECK(length(hash)=64 AND hash NOT GLOB '*[^0-9a-f]*'),
  object_key TEXT NOT NULL UNIQUE,
  byte_size INTEGER NOT NULL CHECK(byte_size>=0),
  state TEXT NOT NULL CHECK(state IN ('uploading','active','deleting')),
  moderation_status TEXT NOT NULL DEFAULT 'allow' CHECK(moderation_status IN ('allow','review','block')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS community_story_asset (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  blob_hash TEXT NOT NULL REFERENCES community_story_blob(hash) ON DELETE RESTRICT,
  media_type TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('data','audio','image','video')),
  state TEXT NOT NULL CHECK(state IN ('reserved','processing','ready','rejected')),
  attachment_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(owner_id,blob_hash)
);
CREATE INDEX IF NOT EXISTS community_story_asset_owner_idx ON community_story_asset(owner_id,updated_at);
CREATE INDEX IF NOT EXISTS community_story_asset_attachment_idx ON community_story_asset(attachment_id) WHERE attachment_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS community_story (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  head INTEGER NOT NULL DEFAULT 0 CHECK(head>=0),
  version INTEGER NOT NULL DEFAULT 0 CHECK(version>=0),
  published_revision INTEGER,
  publishing_revision INTEGER,
  publish_token TEXT,
  publish_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS community_story_owner_idx ON community_story(owner_id,updated_at DESC,id);
CREATE INDEX IF NOT EXISTS community_story_publishing_idx ON community_story(updated_at,id) WHERE publishing_revision IS NOT NULL AND deleted_at IS NULL;
CREATE TABLE IF NOT EXISTS community_story_revision (
  story_id TEXT NOT NULL REFERENCES community_story(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK(revision>0),
  request_id TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  write_version INTEGER NOT NULL CHECK(write_version>0),
  object_key TEXT NOT NULL UNIQUE,
  runtime_key TEXT NOT NULL UNIQUE,
  project_id TEXT NOT NULL,
  compile_error TEXT,
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 120),
  summary TEXT NOT NULL CHECK(length(summary)<=2000),
  locales_json TEXT NOT NULL CHECK(json_valid(locales_json) AND json_type(locales_json)='array'),
  cover_path TEXT,
  visibility TEXT NOT NULL CHECK(visibility IN ('public','unlisted')),
  remix INTEGER NOT NULL CHECK(remix IN (0,1)),
  upstream_id TEXT REFERENCES community_story(id) ON DELETE SET NULL,
  scene_count INTEGER NOT NULL CHECK(scene_count>=0),
  command_count INTEGER NOT NULL CHECK(command_count>=0),
  byte_size INTEGER NOT NULL CHECK(byte_size>=0),
  file_count INTEGER NOT NULL CHECK(file_count>0),
  created_at INTEGER NOT NULL,
  published_at INTEGER,
  deleted_at INTEGER,
  PRIMARY KEY(story_id,revision),
  UNIQUE(story_id,request_id)
);
CREATE INDEX IF NOT EXISTS community_story_public_idx ON community_story_revision(published_at DESC,story_id) WHERE published_at IS NOT NULL AND deleted_at IS NULL;
CREATE TABLE IF NOT EXISTS community_story_revision_asset (
  story_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  asset_id TEXT NOT NULL REFERENCES community_story_asset(id) ON DELETE RESTRICT,
  is_public INTEGER NOT NULL DEFAULT 1 CHECK(is_public IN (0,1)),
  PRIMARY KEY(story_id,revision,asset_id),
  FOREIGN KEY(story_id,revision) REFERENCES community_story_revision(story_id,revision) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS community_story_revision_asset_asset_idx ON community_story_revision_asset(asset_id);
CREATE TABLE IF NOT EXISTS community_story_like (
  story_id TEXT NOT NULL REFERENCES community_story(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(story_id,user_id)
);
CREATE TABLE IF NOT EXISTS community_story_gc (
  object_key TEXT PRIMARY KEY NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS community_story_action (
  story_id TEXT NOT NULL REFERENCES community_story(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('publish','unpublish','delete')),
  payload_hash TEXT NOT NULL,
  applied_version INTEGER NOT NULL CHECK(applied_version>0),
  revision INTEGER NOT NULL CHECK(revision>0),
  created_at INTEGER NOT NULL,
  PRIMARY KEY(story_id,request_id)
);

CREATE TABLE IF NOT EXISTS community_story_remix_grant (
  owner_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  source_story_id TEXT NOT NULL,
  source_revision INTEGER NOT NULL CHECK(source_revision>0),
  source_title TEXT NOT NULL,
  source_owner_uid INTEGER NOT NULL,
  source_owner_name TEXT NOT NULL,
  granted_at INTEGER NOT NULL,
  PRIMARY KEY(owner_id,source_story_id)
);

CREATE TABLE IF NOT EXISTS community_story_remix_revision_grant (
  owner_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  source_story_id TEXT NOT NULL,
  source_revision INTEGER NOT NULL CHECK(source_revision>0),
  source_title TEXT NOT NULL,
  source_owner_uid INTEGER NOT NULL,
  source_owner_name TEXT NOT NULL,
  granted_at INTEGER NOT NULL,
  PRIMARY KEY(owner_id,source_story_id,source_revision)
);
INSERT OR IGNORE INTO community_story_remix_revision_grant
  SELECT owner_id,source_story_id,source_revision,source_title,source_owner_uid,source_owner_name,granted_at
  FROM community_story_remix_grant;

CREATE TABLE IF NOT EXISTS community_story_revision_origin (
  story_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  source_story_id TEXT NOT NULL,
  source_revision INTEGER NOT NULL CHECK(source_revision>0),
  source_title TEXT NOT NULL,
  source_owner_uid INTEGER NOT NULL,
  source_owner_name TEXT NOT NULL,
  PRIMARY KEY(story_id,revision),
  FOREIGN KEY(story_id,revision) REFERENCES community_story_revision(story_id,revision) ON DELETE CASCADE
);
INSERT OR IGNORE INTO community_story_revision_origin
  SELECT r.story_id,r.revision,g.source_story_id,g.source_revision,g.source_title,g.source_owner_uid,g.source_owner_name
  FROM community_story_revision r
  JOIN community_story s ON s.id=r.story_id
  JOIN community_story_remix_grant g ON g.owner_id=s.owner_id AND g.source_story_id=r.upstream_id;
CREATE TABLE IF NOT EXISTS community_story_upload (
  attachment_id TEXT PRIMARY KEY NOT NULL REFERENCES community_attachment(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO community_story_upload(attachment_id,created_at)
SELECT a.attachment_id,min(a.created_at) FROM community_story_asset a
WHERE a.attachment_id IS NOT NULL
 AND EXISTS(SELECT 1 FROM community_attachment attachment WHERE attachment.id=a.attachment_id)
 AND NOT EXISTS(SELECT 1 FROM community_post_attachment link WHERE link.attachment_id=a.attachment_id)
GROUP BY a.attachment_id;
CREATE TRIGGER IF NOT EXISTS community_story_upload_post_insert_guard
BEFORE INSERT ON community_post_attachment
WHEN EXISTS(SELECT 1 FROM community_story_upload story WHERE story.attachment_id=NEW.attachment_id)
BEGIN SELECT RAISE(ABORT,'story_attachment_scope'); END;
CREATE TRIGGER IF NOT EXISTS community_story_upload_post_update_guard
BEFORE UPDATE OF attachment_id ON community_post_attachment
WHEN EXISTS(SELECT 1 FROM community_story_upload story WHERE story.attachment_id=NEW.attachment_id)
BEGIN SELECT RAISE(ABORT,'story_attachment_scope'); END;
CREATE TABLE IF NOT EXISTS community_story_resource_review (
  id TEXT PRIMARY KEY NOT NULL,
  blob_hash TEXT NOT NULL UNIQUE REFERENCES community_story_blob(hash) ON DELETE CASCADE,
  media_type TEXT NOT NULL,
  file_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('review','allow','block')),
  source TEXT NOT NULL CHECK(source IN ('upload','trusted','legacy','manual')),
  reviewer_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  decision_operation_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  decided_at INTEGER
);
CREATE INDEX IF NOT EXISTS community_story_resource_review_pending_idx
 ON community_story_resource_review(created_at DESC,id) WHERE status='review';
INSERT OR IGNORE INTO community_story_resource_review(id,blob_hash,media_type,file_name,status,source,created_at,updated_at)
SELECT lower(hex(randomblob(4)))||'-'||lower(hex(randomblob(2)))||'-4'||substr(lower(hex(randomblob(2))),2)||'-8'||substr(lower(hex(randomblob(2))),2)||'-'||lower(hex(randomblob(6))),
 b.hash,min(a.media_type),b.hash,b.moderation_status,'legacy',b.created_at,b.updated_at
FROM community_story_blob b JOIN community_story_asset a ON a.blob_hash=b.hash
WHERE b.state='active' AND (a.kind='audio' OR a.media_type='image/svg+xml') GROUP BY b.hash;

CREATE TRIGGER IF NOT EXISTS community_story_upload_playlist_insert_guard
BEFORE INSERT ON community_playlist
WHEN EXISTS(SELECT 1 FROM community_story_upload story WHERE story.attachment_id=NEW.cover_attachment_id)
BEGIN SELECT RAISE(ABORT,'story_attachment_scope'); END;
CREATE TRIGGER IF NOT EXISTS community_story_upload_playlist_update_guard
BEFORE UPDATE OF cover_attachment_id ON community_playlist
WHEN EXISTS(SELECT 1 FROM community_story_upload story WHERE story.attachment_id=NEW.cover_attachment_id)
BEGIN SELECT RAISE(ABORT,'story_attachment_scope'); END;
CREATE TRIGGER IF NOT EXISTS community_story_upload_chart_insert_guard
BEFORE INSERT ON community_chart_revision
WHEN EXISTS(SELECT 1 FROM community_story_upload story WHERE story.attachment_id=NEW.cover_attachment_id)
BEGIN SELECT RAISE(ABORT,'story_attachment_scope'); END;
CREATE TRIGGER IF NOT EXISTS community_story_upload_chart_update_guard
BEFORE UPDATE OF cover_attachment_id ON community_chart_revision
WHEN EXISTS(SELECT 1 FROM community_story_upload story WHERE story.attachment_id=NEW.cover_attachment_id)
BEGIN SELECT RAISE(ABORT,'story_attachment_scope'); END;
CREATE TRIGGER IF NOT EXISTS community_story_upload_scope_insert_guard
BEFORE INSERT ON community_story_upload
WHEN EXISTS(SELECT 1 FROM community_post_attachment link WHERE link.attachment_id=NEW.attachment_id)
 OR EXISTS(SELECT 1 FROM community_playlist cover WHERE cover.cover_attachment_id=NEW.attachment_id)
 OR EXISTS(SELECT 1 FROM community_chart_revision cover WHERE cover.cover_attachment_id=NEW.attachment_id)
BEGIN SELECT RAISE(ABORT,'story_attachment_scope'); END;
CREATE TRIGGER IF NOT EXISTS community_story_upload_scope_update_guard
BEFORE UPDATE OF attachment_id ON community_story_upload
WHEN EXISTS(SELECT 1 FROM community_post_attachment link WHERE link.attachment_id=NEW.attachment_id)
 OR EXISTS(SELECT 1 FROM community_playlist cover WHERE cover.cover_attachment_id=NEW.attachment_id)
 OR EXISTS(SELECT 1 FROM community_chart_revision cover WHERE cover.cover_attachment_id=NEW.attachment_id)
BEGIN SELECT RAISE(ABORT,'story_attachment_scope'); END;

CREATE TABLE IF NOT EXISTS community_story_resource_check (
 review_id TEXT PRIMARY KEY NOT NULL REFERENCES community_story_resource_review(id) ON DELETE CASCADE,
 status TEXT NOT NULL CHECK(status IN ('queued','processing','succeeded','review')),
 attempts INTEGER NOT NULL DEFAULT 0,
 lease_token TEXT,
 lease_until INTEGER,
 dispatch_token TEXT,
 dispatched_at INTEGER,
 next_attempt_at INTEGER NOT NULL,
 policy_version TEXT NOT NULL,
 model_id TEXT,
 reason_code TEXT,
 categories_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(categories_json)),
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS community_story_resource_check_dispatch_idx
 ON community_story_resource_check(status,next_attempt_at,updated_at);
CREATE INDEX IF NOT EXISTS community_attachment_content_hash_idx
 ON community_attachment(sha256) WHERE sha256 IS NOT NULL;
CREATE TABLE IF NOT EXISTS official_storage_sweeps (
  region TEXT PRIMARY KEY NOT NULL,
  initialized_at_ms INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  format_version INTEGER NOT NULL DEFAULT 2,
  cursor TEXT,
  next_scan_at_ms INTEGER NOT NULL DEFAULT 0,
  last_completed_at_ms INTEGER,
  first_run_at_ms INTEGER,
  lease_id TEXT,
  lease_until_ms INTEGER NOT NULL DEFAULT 0,
  scanned_objects INTEGER NOT NULL DEFAULT 0,
  orphan_candidates INTEGER NOT NULL DEFAULT 0,
  deleted_objects INTEGER NOT NULL DEFAULT 0,
  known_deleted_bytes INTEGER NOT NULL DEFAULT 0,
  rewritten_objects INTEGER NOT NULL DEFAULT 0,
  saved_bytes INTEGER NOT NULL DEFAULT 0
);
INSERT INTO official_storage_sweeps (region) VALUES ('jp'),('tw'),('en'),('kr') ON CONFLICT(region) DO NOTHING;

CREATE TABLE IF NOT EXISTS official_payload_maintenance (
  payload_key TEXT PRIMARY KEY NOT NULL,
  region TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  uploaded_at_ms INTEGER NOT NULL,
  orphan_at_ms INTEGER,
  compressed_at_ms INTEGER,
  checked_gc_at_ms INTEGER NOT NULL DEFAULT 0,
  retry_at_ms INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);
CREATE INDEX IF NOT EXISTS official_payload_maintenance_due
  ON official_payload_maintenance (region, retry_at_ms, size_bytes DESC);
CREATE INDEX IF NOT EXISTS official_arena_window_payload ON official_arena_window_metadata (payload_key);
CREATE INDEX IF NOT EXISTS official_event_window_metadata_payload ON official_event_window_metadata (payload_key);

CREATE TRIGGER IF NOT EXISTS official_ranking_payload_retirement_clock
AFTER DELETE ON official_ranking_observations
BEGIN
  INSERT INTO official_observation_payload_gc (payload_key,region,snapshot_id)
    VALUES (OLD.payload_key,OLD.region,OLD.snapshot_id) ON CONFLICT(payload_key)
    DO UPDATE SET queued_at_ms=excluded.queued_at_ms WHERE excluded.queued_at_ms>official_observation_payload_gc.queued_at_ms;
END;
CREATE TRIGGER IF NOT EXISTS official_arena_payload_retirement_clock
AFTER DELETE ON official_arena_ranking_observations
BEGIN
  INSERT INTO official_observation_payload_gc (payload_key,region,snapshot_id)
    VALUES (OLD.payload_key,OLD.region,OLD.snapshot_id) ON CONFLICT(payload_key)
    DO UPDATE SET queued_at_ms=excluded.queued_at_ms WHERE excluded.queued_at_ms>official_observation_payload_gc.queued_at_ms;
END;
CREATE TRIGGER IF NOT EXISTS official_event_window_payload_retirement_clock
AFTER DELETE ON official_event_window_observations
BEGIN
  INSERT INTO official_observation_payload_gc (payload_key,region,snapshot_id)
    VALUES (OLD.payload_key,OLD.region,OLD.snapshot_id) ON CONFLICT(payload_key)
    DO UPDATE SET queued_at_ms=excluded.queued_at_ms WHERE excluded.queued_at_ms>official_observation_payload_gc.queued_at_ms;
END;
CREATE TRIGGER IF NOT EXISTS official_population_payload_retirement_clock
AFTER DELETE ON official_arena_population_observations
BEGIN
  INSERT INTO official_observation_payload_gc (payload_key,region,snapshot_id)
    VALUES (OLD.payload_key,OLD.region,OLD.snapshot_id) ON CONFLICT(payload_key)
    DO UPDATE SET queued_at_ms=excluded.queued_at_ms WHERE excluded.queued_at_ms>official_observation_payload_gc.queued_at_ms;
END;

UPDATE official_observation_payload_gc
  SET queued_at_ms=MAX(queued_at_ms,(SELECT initialized_at_ms FROM official_storage_sweeps WHERE region=official_observation_payload_gc.region))
  WHERE region IN ('jp','tw','en','kr');

-- 0076: current-window player names and IDs for complete-board search.
CREATE TABLE IF NOT EXISTS official_ranking_search_windows (
  region TEXT NOT NULL CHECK (region IN ('jp', 'tw', 'en', 'kr')),
  board_key TEXT NOT NULL,
  start_rank INTEGER NOT NULL CHECK (start_rank >= 1),
  snapshot_id TEXT NOT NULL,
  observed_at_ms INTEGER NOT NULL,
  players_json TEXT NOT NULL,
  PRIMARY KEY (region, board_key, start_rank)
);
CREATE TABLE IF NOT EXISTS official_ranking_search_backfills (
  region TEXT NOT NULL CHECK (region IN ('jp', 'tw', 'en', 'kr')),
  board_key TEXT NOT NULL,
  lease_id TEXT NOT NULL,
  lease_until_ms INTEGER NOT NULL,
  PRIMARY KEY (region, board_key)
);
CREATE TABLE IF NOT EXISTS spoiler_setting (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  roles TEXT NOT NULL DEFAULT '["admin"]' CHECK (json_valid(roles) AND json_type(roles) = 'array'),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO spoiler_setting (id, roles, version, updated_at)
VALUES (1, '["admin"]', 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000);

CREATE TABLE IF NOT EXISTS account_spoiler_preference (
  user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS content_visibility_setting (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  policy TEXT NOT NULL CHECK (json_valid(policy) AND json_type(policy) = 'object'),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO content_visibility_setting (id, policy, version, updated_at)
VALUES (1, '{"eventChallengeSongs":true,"types":{}}', 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000);

CREATE TABLE IF NOT EXISTS sponsor_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  tiers_version INTEGER NOT NULL DEFAULT 1 CHECK (tiers_version >= 1),
  source_updated_at TEXT,
  write_token TEXT,
  updated_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO sponsor_state (id, revision, tiers_version, source_updated_at, updated_at)
VALUES (1, 1, 1, NULL, CAST(strftime('%s', 'now') AS INTEGER) * 1000);

CREATE TABLE IF NOT EXISTS sponsor_tier (
  id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 32),
  labels TEXT NOT NULL CHECK (json_valid(labels) AND json_type(labels) = 'object'),
  sort_order INTEGER NOT NULL,
  cny REAL NOT NULL DEFAULT 0 CHECK (cny >= 0),
  usd REAL NOT NULL DEFAULT 0 CHECK (usd >= 0),
  card TEXT
);
INSERT OR IGNORE INTO sponsor_tier (id, labels, sort_order, cny, usd, card) VALUES
  ('black', '{"en":"T.G.W CARD Black","ja":"T.G.W CARD Black","ko":"T.G.W CARD Black","zh-CN":"T.G.W CARD Black","zh-TW":"T.G.W CARD Black"}', 0, 100, 20, 'tgwcard_black_small'),
  ('platinum', '{"en":"T.G.W CARD Platinum","ja":"T.G.W CARD Platinum","ko":"T.G.W CARD Platinum","zh-CN":"T.G.W CARD Platinum","zh-TW":"T.G.W CARD Platinum"}', 1, 50, 10, 'tgwcard_platinum_small'),
  ('gold', '{"en":"T.G.W CARD Gold","ja":"T.G.W CARD Gold","ko":"T.G.W CARD Gold","zh-CN":"T.G.W CARD Gold","zh-TW":"T.G.W CARD Gold"}', 2, 20, 5, 'tgwcard_gold_small'),
  ('normal', '{"en":"T.G.W CARD Normal","ja":"T.G.W CARD Normal","ko":"T.G.W CARD Normal","zh-CN":"T.G.W CARD Normal","zh-TW":"T.G.W CARD Normal"}', 3, 10, 2, 'tgwcard_normal_small'),
  ('custom', '{"en":"Flexible support","ja":"お気持ちの支援","ko":"자유 후원","zh-CN":"随心支持","zh-TW":"隨心支持"}', 4, 0, 0, NULL);

CREATE TABLE IF NOT EXISTS sponsor_source (
  source_key TEXT PRIMARY KEY,
  channel TEXT NOT NULL CHECK (channel IN ('afdian', 'patreon')),
  name TEXT NOT NULL,
  avatar TEXT,
  tier TEXT NOT NULL,
  active INTEGER NOT NULL CHECK (active IN (0, 1)),
  first_at INTEGER NOT NULL,
  last_at INTEGER,
  synced_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sponsor_source_channel_idx ON sponsor_source (channel, synced_at);

CREATE TABLE IF NOT EXISTS sponsor_entry (
  id TEXT PRIMARY KEY CHECK (length(id) = 32),
  source_key TEXT UNIQUE,
  channel TEXT CHECK (channel IS NULL OR channel IN ('afdian', 'patreon', 'kofi', 'alipay', 'wechat', 'other')),
  name TEXT CHECK (name IS NULL OR length(name) BETWEEN 1 AND 40),
  avatar TEXT CHECK (avatar IS NULL OR length(avatar) <= 512),
  message TEXT CHECK (message IS NULL OR length(message) <= 280),
  tier TEXT,
  status TEXT CHECK (status IS NULL OR status IN ('active', 'past')),
  first_at INTEGER,
  last_at INTEGER,
  hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (source_key IS NOT NULL OR (channel IS NOT NULL AND name IS NOT NULL AND first_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS kofi_payment_message (
  message_id TEXT PRIMARY KEY REFERENCES kofi_payment(message_id) ON DELETE CASCADE,
  message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 280)
);

-- An administrator's amount for one supporter. No row follows the source; NULL amount and currency publish none.
CREATE TABLE IF NOT EXISTS sponsor_amount (
  entry_id TEXT PRIMARY KEY REFERENCES sponsor_entry(id) ON DELETE CASCADE,
  amount TEXT CHECK (amount IS NULL OR (length(amount) BETWEEN 1 AND 16 AND CAST(amount AS REAL) > 0)),
  currency TEXT CHECK (currency IS NULL OR (length(currency) = 3 AND currency = upper(currency))),
  updated_at INTEGER NOT NULL,
  CHECK ((amount IS NULL) = (currency IS NULL))
);

INSERT OR IGNORE INTO sponsor_entry (id, source_key, created_at, updated_at)
SELECT lower(hex(randomblob(16))), 'kofi:' || supporter,
       CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM kofi_payment
GROUP BY supporter;

CREATE TABLE IF NOT EXISTS event_ranking_archive (
  region TEXT NOT NULL CHECK (region IN ('jp', 'tw', 'en', 'kr')),
  event_id TEXT NOT NULL,
  event_json TEXT NOT NULL CHECK (json_valid(event_json)),
  updated_at_ms INTEGER NOT NULL,
  PRIMARY KEY (region, event_id)
);

CREATE TABLE IF NOT EXISTS event_ranking_archive_boards (
  region TEXT NOT NULL CHECK (region IN ('jp', 'tw', 'en', 'kr')),
  event_id TEXT NOT NULL,
  challenge_id TEXT NOT NULL,
  body_json TEXT NOT NULL CHECK (json_valid(body_json)),
  observed_at_ms INTEGER NOT NULL,
  PRIMARY KEY (region, event_id, challenge_id)
);
CREATE TABLE IF NOT EXISTS community_comment_impression (
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  comment_id TEXT NOT NULL REFERENCES community_comment(id) ON DELETE CASCADE,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  seen_count INTEGER NOT NULL DEFAULT 1 CHECK (seen_count >= 1),
  PRIMARY KEY (user_id, comment_id),
  CHECK (last_seen_at >= first_seen_at)
);

CREATE INDEX IF NOT EXISTS community_comment_impression_recent_idx
  ON community_comment_impression(user_id, last_seen_at DESC, comment_id);
CREATE TABLE IF NOT EXISTS account_api_token_resource_scope (
  token_id TEXT PRIMARY KEY REFERENCES account_api_token(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS community_chart_public_id (
  public_id INTEGER PRIMARY KEY AUTOINCREMENT CHECK (public_id BETWEEN 1 AND 9007199254740991),
  chart_id TEXT NOT NULL UNIQUE REFERENCES community_chart(id) ON DELETE CASCADE
);

CREATE TRIGGER IF NOT EXISTS community_chart_public_id_after_insert
AFTER INSERT ON community_chart
BEGIN
  INSERT OR IGNORE INTO community_chart_public_id (chart_id) VALUES (NEW.id);
END;

INSERT INTO community_chart_public_id (chart_id)
SELECT chart.id FROM community_chart AS chart
WHERE NOT EXISTS (SELECT 1 FROM community_chart_public_id AS identity WHERE identity.chart_id = chart.id)
ORDER BY chart.created_at, chart.id;
CREATE TABLE IF NOT EXISTS account_gacha_history_alias (
  user_id TEXT NOT NULL,
  alias_key TEXT NOT NULL CHECK (length(alias_key) = 64 AND alias_key NOT GLOB '*[^a-f0-9]*'),
  canonical_key TEXT NOT NULL,
  server TEXT NOT NULL CHECK (server IN ('jp', 'global-hmt', 'global-en', 'global-kr')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, alias_key),
  FOREIGN KEY (user_id, canonical_key) REFERENCES account_gacha_history(user_id, account_key) ON DELETE CASCADE,
  CHECK (alias_key <> canonical_key)
);
CREATE INDEX IF NOT EXISTS idx_gacha_history_alias_target ON account_gacha_history_alias(user_id, canonical_key);

CREATE TABLE IF NOT EXISTS account_gacha_history_original (
  user_id TEXT NOT NULL,
  account_key TEXT NOT NULL,
  history_json TEXT NOT NULL CHECK (json_valid(history_json) AND length(CAST(history_json AS BLOB)) <= 1048576),
  revision INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, account_key),
  FOREIGN KEY (user_id, account_key) REFERENCES account_gacha_history(user_id, account_key) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS account_gacha_history_combine (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  canonical_key TEXT NOT NULL,
  sources_json TEXT NOT NULL CHECK (json_valid(sources_json) AND json_type(sources_json) = 'array' AND json_array_length(sources_json) BETWEEN 2 AND 64),
  history_json TEXT NOT NULL CHECK (json_valid(history_json) AND length(CAST(history_json AS BLOB)) <= 1048576),
  created_at INTEGER NOT NULL
);

CREATE TRIGGER IF NOT EXISTS gacha_history_combine_guard
BEFORE INSERT ON account_gacha_history_combine
BEGIN
  SELECT CASE WHEN
    NOT EXISTS (SELECT 1 FROM account_gacha_history h JOIN json_each(NEW.sources_json) s
      ON h.account_key = json_extract(s.value, '$.accountKey') AND h.revision = json_extract(s.value, '$.revision')
      WHERE h.user_id = NEW.user_id AND h.account_key = NEW.canonical_key)
    OR EXISTS (SELECT 1 FROM account_gacha_history_alias WHERE user_id = NEW.user_id AND alias_key = NEW.canonical_key)
    OR (SELECT COUNT(DISTINCT json_extract(value, '$.accountKey')) FROM json_each(NEW.sources_json)) <> json_array_length(NEW.sources_json)
    OR EXISTS (SELECT 1 FROM json_each(NEW.sources_json) s
      LEFT JOIN account_gacha_history h ON h.user_id = NEW.user_id AND h.account_key = json_extract(s.value, '$.accountKey')
      WHERE (json_type(s.value, '$.revision') = 'null' AND h.account_key IS NOT NULL)
        OR (json_type(s.value, '$.revision') <> 'null' AND (h.account_key IS NULL OR h.revision <> json_extract(s.value, '$.revision')))
        OR (h.account_key IS NOT NULL AND h.server <> (SELECT server FROM account_gacha_history WHERE user_id = NEW.user_id AND account_key = NEW.canonical_key)))
    OR EXISTS (SELECT 1 FROM account_gacha_history_alias a JOIN json_each(NEW.sources_json) s ON a.alias_key = json_extract(s.value, '$.accountKey')
      WHERE a.user_id = NEW.user_id AND a.canonical_key NOT IN (SELECT json_extract(value, '$.accountKey') FROM json_each(NEW.sources_json)))
    THEN RAISE(ABORT, 'history_merge_conflict') END;
END;

CREATE TRIGGER IF NOT EXISTS gacha_history_combine_apply
AFTER INSERT ON account_gacha_history_combine
BEGIN
  INSERT OR IGNORE INTO account_gacha_history_original(user_id, account_key, history_json, revision, updated_at)
    SELECT user_id, account_key, history_json, revision, updated_at FROM account_gacha_history
    WHERE user_id = NEW.user_id AND account_key = NEW.canonical_key;
  UPDATE account_gacha_history SET history_json = NEW.history_json, revision = revision + 1, updated_at = NEW.created_at,
    refresh_requested = refresh_requested + COALESCE((SELECT SUM(h.refresh_requested - h.refresh_completed) FROM account_gacha_history h
      JOIN json_each(NEW.sources_json) s ON h.account_key = json_extract(s.value, '$.accountKey')
      WHERE h.user_id = NEW.user_id AND h.account_key <> NEW.canonical_key AND NOT EXISTS
        (SELECT 1 FROM account_gacha_history_alias a WHERE a.user_id = h.user_id AND a.alias_key = h.account_key)), 0)
    WHERE user_id = NEW.user_id AND account_key = NEW.canonical_key;
  UPDATE account_gacha_history_alias SET canonical_key = NEW.canonical_key WHERE user_id = NEW.user_id
    AND canonical_key IN (SELECT json_extract(value, '$.accountKey') FROM json_each(NEW.sources_json));
  INSERT INTO account_gacha_history_alias(user_id, alias_key, canonical_key, server, created_at)
    SELECT NEW.user_id, json_extract(s.value, '$.accountKey'), NEW.canonical_key, h.server, NEW.created_at
    FROM json_each(NEW.sources_json) s JOIN account_gacha_history h ON h.user_id = NEW.user_id AND h.account_key = NEW.canonical_key
    WHERE json_extract(s.value, '$.accountKey') <> NEW.canonical_key
    ON CONFLICT(user_id, alias_key) DO UPDATE SET canonical_key = excluded.canonical_key;
  DELETE FROM account_gacha_history_combine WHERE id = NEW.id;
END;

CREATE TABLE IF NOT EXISTS account_game_tool (
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  tool TEXT NOT NULL CHECK (tool IN ('team', 'songs', 'history')),
  server TEXT NOT NULL REFERENCES resource_server(slug),
  uid TEXT,
  metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json) AND length(CAST(metadata_json AS BLOB)) <= 8192),
  source_time INTEGER NOT NULL DEFAULT 0,
  settings_json TEXT CHECK (settings_json IS NULL OR json_valid(settings_json) AND length(CAST(settings_json AS BLOB)) <= 512),
  settings_time INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, id),
  UNIQUE (user_id, tool, server, uid)
);

CREATE TABLE IF NOT EXISTS account_game_tool_box (
  user_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  box_json TEXT NOT NULL CHECK (
    json_valid(box_json) AND json_type(box_json) = 'object'
    AND COALESCE(json_extract(box_json, '$.schema'), '') = 'haneoka-team-box-v1'
    AND length(CAST(box_json AS BLOB)) <= 1048576
  ),
  revision INTEGER NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  PRIMARY KEY (user_id, account_id),
  FOREIGN KEY (user_id, account_id) REFERENCES account_game_tool(user_id, id) ON DELETE CASCADE
);

CREATE TRIGGER IF NOT EXISTS account_game_tool_after_profile_delete
AFTER UPDATE OF status ON community_profile
WHEN NEW.status = 'deleted'
BEGIN
  DELETE FROM account_game_tool WHERE user_id = NEW.user_id;
END;

CREATE TABLE IF NOT EXISTS account_game_tool_purge (
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
) WITHOUT ROWID;

CREATE TRIGGER IF NOT EXISTS account_game_tool_purges_after_profile_delete
AFTER UPDATE OF status ON community_profile
WHEN NEW.status = 'deleted'
BEGIN
  DELETE FROM account_game_tool_purge WHERE user_id = NEW.user_id;
END;

CREATE TABLE IF NOT EXISTS account_private_game_save (
  user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  snapshot_time INTEGER NOT NULL,
  digest TEXT NOT NULL,
  metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json) AND length(CAST(metadata_json AS BLOB)) <= 4096),
  PRIMARY KEY (user_id, id)
);

CREATE TRIGGER IF NOT EXISTS private_game_save_after_profile_delete
AFTER UPDATE OF status ON community_profile
WHEN NEW.status = 'deleted'
BEGIN
  DELETE FROM account_private_game_save WHERE user_id = NEW.user_id;
END;

CREATE TABLE IF NOT EXISTS _player_profile_observations (
  region TEXT NOT NULL,
  profile_id TEXT NOT NULL,
  observed_at_ms INTEGER NOT NULL,
  PRIMARY KEY (region, profile_id),
  FOREIGN KEY (region, profile_id) REFERENCES official_player_profiles(region, profile_id)
    ON DELETE CASCADE ON UPDATE CASCADE
) WITHOUT ROWID;

-- Sonolus community identity
CREATE TABLE IF NOT EXISTS sonolus_account_link (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  sonolus_id TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  linked_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sonolus_link_challenge (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  browser_session_id TEXT NOT NULL REFERENCES "session"(id) ON DELETE CASCADE,
  digest TEXT NOT NULL UNIQUE,
  endpoint TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  sonolus_id TEXT,
  display_name TEXT
);

CREATE TABLE IF NOT EXISTS sonolus_community_session (
  digest TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES sonolus_account_link(user_id) ON DELETE CASCADE,
  proof TEXT NOT NULL UNIQUE,
  origin TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS sonolus_community_session_expiry ON sonolus_community_session(expires_at);
CREATE INDEX IF NOT EXISTS sonolus_community_session_owner ON sonolus_community_session(user_id);
CREATE INDEX IF NOT EXISTS sonolus_link_challenge_expiry ON sonolus_link_challenge(expires_at);
CREATE INDEX IF NOT EXISTS sonolus_link_challenge_browser ON sonolus_link_challenge(browser_session_id);

CREATE INDEX IF NOT EXISTS community_story_asset_linked_hash_idx
  ON community_story_asset(blob_hash) WHERE attachment_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS community_chart_publication (
  chart_id TEXT PRIMARY KEY NOT NULL,
  revision INTEGER NOT NULL,
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'unlisted')),
  FOREIGN KEY (chart_id, revision) REFERENCES community_chart_revision(chart_id, revision) ON DELETE CASCADE
);

CREATE TRIGGER IF NOT EXISTS community_chart_approve_pending_cover
AFTER UPDATE OF status, moderation_status ON community_attachment
WHEN NEW.status = 'ready' AND NEW.moderation_status = 'allow' AND NEW.deleted_at IS NULL
  AND (OLD.status <> 'ready' OR OLD.moderation_status <> 'allow')
BEGIN
  UPDATE community_chart_revision
  SET published_at = NEW.updated_at
  WHERE cover_attachment_id = NEW.id AND published_at IS NULL
    AND EXISTS (
      SELECT 1 FROM community_chart_publication pending
      WHERE pending.chart_id = community_chart_revision.chart_id AND pending.revision = community_chart_revision.revision
    );

  UPDATE community_chart
  SET (published_revision, visibility, updated_at) = (
    SELECT pending.revision, pending.visibility, MAX(community_chart.updated_at, NEW.updated_at)
    FROM community_chart_publication pending
    WHERE pending.chart_id = community_chart.id
  )
  WHERE deleted_at IS NULL AND id IN (
    SELECT revision.chart_id FROM community_chart_revision revision
    JOIN community_chart_publication pending ON pending.chart_id = revision.chart_id AND pending.revision = revision.revision
    WHERE revision.cover_attachment_id = NEW.id
  );

  DELETE FROM community_chart_publication
  WHERE (chart_id, revision) IN (
    SELECT chart_id, revision FROM community_chart_revision WHERE cover_attachment_id = NEW.id
  );
END;

CREATE TRIGGER IF NOT EXISTS community_chart_clear_pending_publication
AFTER UPDATE OF published_revision, deleted_at ON community_chart
WHEN NEW.published_revision IS NULL OR NEW.deleted_at IS NOT NULL
BEGIN
  DELETE FROM community_chart_publication WHERE chart_id = NEW.id;
END;
CREATE INDEX IF NOT EXISTS official_event_window_rank_timeline
  ON official_event_window_observations (region, event_id, start_rank, observed_at_ms);

CREATE TABLE IF NOT EXISTS image_derivatives (
  identity TEXT NOT NULL,
  width INTEGER NOT NULL,
  format TEXT NOT NULL,
  source_path TEXT NOT NULL,
  source_bytes INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (identity, width, format)
);
CREATE INDEX IF NOT EXISTS image_derivatives_created_at ON image_derivatives (created_at);

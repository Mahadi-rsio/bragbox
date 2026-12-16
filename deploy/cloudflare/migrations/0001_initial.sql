CREATE TABLE "installation" ("id" varchar(36) primary key);

CREATE TABLE "site" ("id" varchar(36) primary key, "name" varchar(120) not null, "description" text not null, "theme" varchar(30) not null, "owner" varchar(64) not null);

CREATE TABLE "content" ("id" varchar(36) primary key, "kind" varchar(10) not null, "title" varchar(180) not null, "slug" varchar(180) not null, "blocks" text not null, "version" integer not null, "updated" varchar(30) not null, "liveSlug" varchar(180), "liveTitle" varchar(180), "liveBlocks" text, constraint "draft_route" unique ("kind", "slug"), constraint "live_route" unique ("kind", "liveSlug"));

CREATE TABLE "revision" ("contentId" varchar(36) references "content" ("id") on delete cascade, "version" integer not null, "title" varchar(180) not null, "slug" varchar(180) not null, "blocks" text not null, "updated" varchar(30) not null, constraint "revision_pk" primary key ("contentId", "version"));

CREATE TABLE "plugin" ("id" varchar(100) primary key, "active" integer not null, "package" text, "executable" text);

CREATE TABLE "plugin_connection" ("id" varchar(100) primary key, "credentials" text not null);

CREATE TABLE "application" ("id" varchar(36) primary key, "slug" varchar(120) not null unique, "title" varchar(120) not null, "draft" text not null, "live" text, "version" integer not null);

CREATE TABLE "app_revision" ("appId" varchar(36) not null references "application" ("id") on delete cascade, "version" integer not null, "document" text not null, constraint "app_revision_pk" primary key ("appId", "version"));

CREATE TABLE "app_member" ("appId" varchar(36) not null references "application" ("id") on delete cascade, "userId" varchar(64) not null, "role" varchar(10) not null, constraint "app_member_pk" primary key ("appId", "userId"));

CREATE TABLE "app_invite" ("tokenHash" varchar(64) primary key, "appId" varchar(36) not null references "application" ("id") on delete cascade, "email" varchar(254) not null, "role" varchar(10) not null, "expiresAt" varchar(30) not null);

CREATE TABLE "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" integer not null, "image" text, "createdAt" date not null, "updatedAt" date not null);

CREATE TABLE "session" ("id" text not null primary key, "expiresAt" date not null, "token" text not null unique, "createdAt" date not null, "updatedAt" date not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" ("id") on delete cascade);

CREATE TABLE "account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" ("id") on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" date, "refreshTokenExpiresAt" date, "scope" text, "password" text, "createdAt" date not null, "updatedAt" date not null);

CREATE TABLE "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" date not null, "createdAt" date not null, "updatedAt" date not null);

CREATE INDEX "session_userId_idx" on "session" ("userId");

CREATE INDEX "account_userId_idx" on "account" ("userId");

CREATE INDEX "verification_identifier_idx" on "verification" ("identifier");

-- OBS Studio plugin: connections, device authorization, sessions, releases, diagnostics. Additive only.
-- CreateEnum
CREATE TYPE "ObsConnectionStatus" AS ENUM ('ACTIVE', 'REVOKED');

-- CreateEnum
CREATE TYPE "ObsAuthorizationStatus" AS ENUM ('PENDING', 'APPROVED', 'DENIED', 'CONSUMED');

-- CreateEnum
CREATE TYPE "ObsReleaseSupport" AS ENUM ('SUPPORTED', 'DEPRECATED', 'DISABLED');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "presentationAppearance" JSONB;

-- CreateTable
CREATE TABLE "ObsConnection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "ObsConnectionStatus" NOT NULL DEFAULT 'ACTIVE',
    "clientName" TEXT NOT NULL,
    "os" TEXT NOT NULL,
    "osVersion" TEXT,
    "arch" TEXT NOT NULL,
    "obsVersion" TEXT NOT NULL,
    "pluginVersion" TEXT NOT NULL,
    "accessTokenHash" TEXT NOT NULL,
    "accessExpiresAt" TIMESTAMPTZ(3) NOT NULL,
    "latencyMs" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastActiveAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMPTZ(3),
    "revokedReason" TEXT,

    CONSTRAINT "ObsConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ObsRefreshToken" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ObsRefreshToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ObsDeviceAuthorization" (
    "id" TEXT NOT NULL,
    "deviceCodeHash" TEXT NOT NULL,
    "userCodeHash" TEXT NOT NULL,
    "status" "ObsAuthorizationStatus" NOT NULL DEFAULT 'PENDING',
    "userId" TEXT,
    "clientName" TEXT NOT NULL,
    "os" TEXT NOT NULL,
    "osVersion" TEXT,
    "arch" TEXT NOT NULL,
    "obsVersion" TEXT NOT NULL,
    "pluginVersion" TEXT NOT NULL,
    "intervalSeconds" INTEGER NOT NULL,
    "lastPolledAt" TIMESTAMPTZ(3),
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "decidedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ObsDeviceAuthorization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ObsSession" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "serviceSessionId" TEXT NOT NULL,
    "resumeTokenHash" TEXT NOT NULL,
    "joinedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leftAt" TIMESTAMPTZ(3),

    CONSTRAINT "ObsSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ObsReleaseMetadata" (
    "id" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "support" "ObsReleaseSupport" NOT NULL DEFAULT 'SUPPORTED',
    "published" BOOLEAN NOT NULL DEFAULT false,
    "minObsVersion" TEXT NOT NULL,
    "maxObsVersion" TEXT,
    "notes" TEXT NOT NULL DEFAULT '',
    "knownIssues" TEXT NOT NULL DEFAULT '',
    "artifacts" JSONB NOT NULL DEFAULT '[]',
    "publishedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ObsReleaseMetadata_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ObsReleasePolicy" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "minimumPluginVersion" TEXT,
    "notice" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ObsReleasePolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ObsAuditEvent" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    "connectionId" TEXT,
    "kind" TEXT NOT NULL,
    "code" TEXT,
    "pluginVersion" TEXT,
    "obsVersion" TEXT,
    "os" TEXT,

    CONSTRAINT "ObsAuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ObsConnection_accessTokenHash_key" ON "ObsConnection"("accessTokenHash");

-- CreateIndex
CREATE INDEX "ObsConnection_userId_status_idx" ON "ObsConnection"("userId", "status");

-- CreateIndex
CREATE INDEX "ObsConnection_status_lastActiveAt_idx" ON "ObsConnection"("status", "lastActiveAt");

-- CreateIndex
CREATE UNIQUE INDEX "ObsRefreshToken_tokenHash_key" ON "ObsRefreshToken"("tokenHash");

-- CreateIndex
CREATE INDEX "ObsRefreshToken_connectionId_usedAt_idx" ON "ObsRefreshToken"("connectionId", "usedAt");

-- CreateIndex
CREATE INDEX "ObsRefreshToken_expiresAt_idx" ON "ObsRefreshToken"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "ObsDeviceAuthorization_deviceCodeHash_key" ON "ObsDeviceAuthorization"("deviceCodeHash");

-- CreateIndex
CREATE UNIQUE INDEX "ObsDeviceAuthorization_userCodeHash_key" ON "ObsDeviceAuthorization"("userCodeHash");

-- CreateIndex
CREATE INDEX "ObsDeviceAuthorization_expiresAt_idx" ON "ObsDeviceAuthorization"("expiresAt");

-- CreateIndex
CREATE INDEX "ObsDeviceAuthorization_userId_idx" ON "ObsDeviceAuthorization"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ObsSession_resumeTokenHash_key" ON "ObsSession"("resumeTokenHash");

-- CreateIndex
CREATE INDEX "ObsSession_serviceSessionId_leftAt_idx" ON "ObsSession"("serviceSessionId", "leftAt");

-- CreateIndex
CREATE UNIQUE INDEX "ObsSession_connectionId_serviceSessionId_key" ON "ObsSession"("connectionId", "serviceSessionId");

-- CreateIndex
CREATE UNIQUE INDEX "ObsReleaseMetadata_version_key" ON "ObsReleaseMetadata"("version");

-- CreateIndex
CREATE INDEX "ObsReleaseMetadata_published_publishedAt_idx" ON "ObsReleaseMetadata"("published", "publishedAt");

-- CreateIndex
CREATE INDEX "ObsAuditEvent_at_idx" ON "ObsAuditEvent"("at");

-- CreateIndex
CREATE INDEX "ObsAuditEvent_kind_at_idx" ON "ObsAuditEvent"("kind", "at");

-- CreateIndex
CREATE INDEX "ObsAuditEvent_userId_at_idx" ON "ObsAuditEvent"("userId", "at");

-- CreateIndex
CREATE INDEX "ObsAuditEvent_connectionId_at_idx" ON "ObsAuditEvent"("connectionId", "at");

-- AddForeignKey
ALTER TABLE "ObsConnection" ADD CONSTRAINT "ObsConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ObsRefreshToken" ADD CONSTRAINT "ObsRefreshToken_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "ObsConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ObsDeviceAuthorization" ADD CONSTRAINT "ObsDeviceAuthorization_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ObsSession" ADD CONSTRAINT "ObsSession_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "ObsConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ObsSession" ADD CONSTRAINT "ObsSession_serviceSessionId_fkey" FOREIGN KEY ("serviceSessionId") REFERENCES "ServiceSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;


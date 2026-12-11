-- CreateTable
CREATE TABLE "modules" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "work_items" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "moduleId" INTEGER NOT NULL,
    "itemType" TEXT NOT NULL,
    "referenceCode" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "currentStage" TEXT,
    "dueAt" DATETIME,
    "warehouseId" INTEGER,
    "clientId" INTEGER,
    "teamKey" TEXT,
    "assigneeUserId" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "work_items_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "modules" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "work_items_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "work_items_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "work_items_assigneeUserId_fkey" FOREIGN KEY ("assigneeUserId") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "occurredAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorUserId" INTEGER,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "beforeValue" JSONB,
    "afterValue" JSONB,
    "ipAddress" TEXT,
    CONSTRAINT "audit_logs_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

-- CreateTable
CREATE TABLE "jobs" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "runAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" DATETIME,
    "lockedBy" TEXT,
    "lastError" TEXT,
    "dedupeKey" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "teams" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "leadUserId" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "teams_leadUserId_fkey" FOREIGN KEY ("leadUserId") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "roles" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT
);

-- CreateTable
CREATE TABLE "users" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "email" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "teamId" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "authProvider" TEXT NOT NULL DEFAULT 'LOCAL',
    "externalId" TEXT,
    "passwordHash" TEXT,
    "passwordChangedAt" DATETIME,
    "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" DATETIME,
    "lastLoginAt" DATETIME,
    "createdById" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "users_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "teams" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "users_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "user_roles" (
    "userId" INTEGER NOT NULL,
    "roleId" INTEGER NOT NULL,
    "assignedById" INTEGER,
    "assignedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("userId", "roleId"),
    CONSTRAINT "user_roles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "user_roles_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "roles" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "user_roles_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "warehouses" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "timeZone" TEXT NOT NULL DEFAULT 'Asia/Colombo',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "siteHeadUserId" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "warehouses_siteHeadUserId_fkey" FOREIGN KEY ("siteHeadUserId") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "clients" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "mbdOwnerUserId" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "clients_mbdOwnerUserId_fkey" FOREIGN KEY ("mbdOwnerUserId") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "client_warehouses" (
    "clientId" INTEGER NOT NULL,
    "warehouseId" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("clientId", "warehouseId"),
    CONSTRAINT "client_warehouses_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "client_warehouses_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "holidays" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "date" DATETIME NOT NULL,
    "name" TEXT NOT NULL,
    "createdById" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "holidays_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "user_warehouses" (
    "userId" INTEGER NOT NULL,
    "warehouseId" INTEGER NOT NULL,

    PRIMARY KEY ("userId", "warehouseId"),
    CONSTRAINT "user_warehouses_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "user_warehouses_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "reports" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT,
    "moduleId" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "reports_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "modules" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "role_report_grants" (
    "roleId" INTEGER NOT NULL,
    "reportId" INTEGER NOT NULL,

    PRIMARY KEY ("roleId", "reportId"),
    CONSTRAINT "role_report_grants_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "roles" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "role_report_grants_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "reports" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "user_report_grants" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "userId" INTEGER NOT NULL,
    "reportId" INTEGER NOT NULL,
    "effect" TEXT NOT NULL,
    "reason" TEXT,
    "grantedById" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "user_report_grants_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "user_report_grants_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "reports" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "user_report_grants_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "tokenHash" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL,
    "endedAt" DATETIME,
    "endReason" TEXT,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    CONSTRAINT "sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "password_tokens" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "tokenHash" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "purpose" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "usedAt" DATETIME,
    "revokedAt" DATETIME,
    "createdById" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "password_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "password_tokens_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "sops" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "warehouseId" INTEGER NOT NULL,
    "clientId" INTEGER,
    "title" TEXT NOT NULL,
    "ownerUserId" INTEGER NOT NULL,
    "agreementClauseRef" TEXT,
    "currentActiveVersionId" INTEGER,
    "createdById" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "sops_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "sops_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "sops_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "sops_currentActiveVersionId_fkey" FOREIGN KEY ("currentActiveVersionId") REFERENCES "sop_versions" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "sops_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "sop_versions" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "sopId" INTEGER NOT NULL,
    "versionNo" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "documentStatus" TEXT NOT NULL DEFAULT 'DRAFT',
    "reason" TEXT NOT NULL,
    "reasonNote" TEXT,
    "effectiveAt" DATETIME,
    "supersededById" INTEGER,
    "addendumPending" BOOLEAN NOT NULL DEFAULT false,
    "activeKey" INTEGER,
    "openKey" INTEGER,
    "createdById" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "sop_versions_sopId_fkey" FOREIGN KEY ("sopId") REFERENCES "sops" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "sop_versions_supersededById_fkey" FOREIGN KEY ("supersededById") REFERENCES "sop_versions" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "sop_versions_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "sop_drafts" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "versionId" INTEGER NOT NULL,
    "draftNo" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "createdById" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sop_drafts_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "sop_versions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "sop_drafts_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "stored_files" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "storageKey" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "scanStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "scanDetail" TEXT,
    "scannedAt" DATETIME,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "sopId" INTEGER NOT NULL,
    "versionId" INTEGER,
    "draftId" INTEGER,
    "stageTaskId" INTEGER,
    "uploadedById" INTEGER NOT NULL,
    "uploadedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "purgedAt" DATETIME,
    CONSTRAINT "stored_files_sopId_fkey" FOREIGN KEY ("sopId") REFERENCES "sops" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "stored_files_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "sop_versions" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "stored_files_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "sop_drafts" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "stored_files_stageTaskId_fkey" FOREIGN KEY ("stageTaskId") REFERENCES "stage_tasks" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "stored_files_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "workflow_definitions" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "moduleId" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedById" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "workflow_definitions_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "modules" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "workflow_definitions_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "stage_definitions" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "definitionId" INTEGER NOT NULL,
    "stageNo" INTEGER NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "teamKey" TEXT NOT NULL,
    "slaDays" INTEGER NOT NULL,
    "evidence" TEXT NOT NULL,
    "applies" BOOLEAN NOT NULL DEFAULT true,
    "allowReturn" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "stage_definitions_definitionId_fkey" FOREIGN KEY ("definitionId") REFERENCES "workflow_definitions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "workflows" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "sopId" INTEGER NOT NULL,
    "versionId" INTEGER NOT NULL,
    "definitionId" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'IN_PROGRESS',
    "runningKey" INTEGER,
    "currentStageNo" INTEGER,
    "draftNo" INTEGER NOT NULL,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "cancelRequestedAt" DATETIME,
    "cancelRequestedById" INTEGER,
    "cancelReason" TEXT,
    "rowVersion" INTEGER NOT NULL DEFAULT 0,
    "workItemId" INTEGER NOT NULL,
    "startedById" INTEGER NOT NULL,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" DATETIME,
    "cancelledAt" DATETIME,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "workflows_sopId_fkey" FOREIGN KEY ("sopId") REFERENCES "sops" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "workflows_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "sop_versions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "workflows_definitionId_fkey" FOREIGN KEY ("definitionId") REFERENCES "workflow_definitions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "workflows_cancelRequestedById_fkey" FOREIGN KEY ("cancelRequestedById") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "workflows_workItemId_fkey" FOREIGN KEY ("workItemId") REFERENCES "work_items" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "workflows_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "stage_tasks" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "workflowId" INTEGER NOT NULL,
    "stageNo" INTEGER NOT NULL,
    "draftNo" INTEGER NOT NULL,
    "teamKey" TEXT NOT NULL,
    "assigneeUserId" INTEGER,
    "status" TEXT NOT NULL,
    "startedAt" DATETIME,
    "dueAt" DATETIME,
    "completedAt" DATETIME,
    "completedById" INTEGER,
    "outcome" TEXT,
    "comment" TEXT,
    "statusChangedAt" DATETIME,
    "holdSeconds" INTEGER NOT NULL DEFAULT 0,
    "awaitingSeconds" INTEGER NOT NULL DEFAULT 0,
    "pausedRemainingSeconds" INTEGER,
    "statusBeforeHold" TEXT,
    "details" JSONB,
    "rowVersion" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "stage_tasks_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "workflows" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "stage_tasks_assigneeUserId_fkey" FOREIGN KEY ("assigneeUserId") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "stage_tasks_completedById_fkey" FOREIGN KEY ("completedById") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "stage_intervals" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "stageTaskId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "startedAt" DATETIME NOT NULL,
    "endedAt" DATETIME,
    "reason" TEXT,
    "startedById" INTEGER NOT NULL,
    "endedById" INTEGER,
    CONSTRAINT "stage_intervals_stageTaskId_fkey" FOREIGN KEY ("stageTaskId") REFERENCES "stage_tasks" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "stage_intervals_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "stage_intervals_endedById_fkey" FOREIGN KEY ("endedById") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "stage_events" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "workflowId" INTEGER NOT NULL,
    "stageTaskId" INTEGER,
    "stageNo" INTEGER,
    "draftNo" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT,
    "outcome" TEXT,
    "reason" TEXT,
    "actorUserId" INTEGER,
    "occurredAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "stage_events_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "workflows" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "stage_events_stageTaskId_fkey" FOREIGN KEY ("stageTaskId") REFERENCES "stage_tasks" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "stage_events_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "reviewer_nominations" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "sopId" INTEGER NOT NULL,
    "stageTaskId" INTEGER NOT NULL,
    "reviewerUserId" INTEGER NOT NULL,
    "nominatedById" INTEGER NOT NULL,
    "nominatedAt" DATETIME NOT NULL,
    "response" TEXT,
    "comment" TEXT,
    "respondedAt" DATETIME,
    "removedAt" DATETIME,
    "removedById" INTEGER,
    "removedReason" TEXT,
    "recordedById" INTEGER,
    CONSTRAINT "reviewer_nominations_sopId_fkey" FOREIGN KEY ("sopId") REFERENCES "sops" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "reviewer_nominations_stageTaskId_fkey" FOREIGN KEY ("stageTaskId") REFERENCES "stage_tasks" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "reviewer_nominations_reviewerUserId_fkey" FOREIGN KEY ("reviewerUserId") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "reviewer_nominations_nominatedById_fkey" FOREIGN KEY ("nominatedById") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "reviewer_nominations_removedById_fkey" FOREIGN KEY ("removedById") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "reviewer_nominations_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "import_batches" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "status" TEXT NOT NULL DEFAULT 'DRY_RUN',
    "workbookName" TEXT NOT NULL,
    "workbookKey" TEXT NOT NULL,
    "workbookSha256" TEXT NOT NULL,
    "failureReason" TEXT,
    "errorReportKey" TEXT,
    "dryRunTotals" JSONB,
    "checkedAt" DATETIME,
    "filesChangedAt" DATETIME,
    "resultTotals" JSONB,
    "committedAt" DATETIME,
    "committedById" INTEGER,
    "signedOffAt" DATETIME,
    "signedOffById" INTEGER,
    "signOffNote" TEXT,
    "createdById" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "import_batches_committedById_fkey" FOREIGN KEY ("committedById") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "import_batches_signedOffById_fkey" FOREIGN KEY ("signedOffById") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "import_batches_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "import_issues" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "batchId" INTEGER NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "column" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    CONSTRAINT "import_issues_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "import_batches" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "import_files" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "batchId" INTEGER NOT NULL,
    "originalName" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "storedFileId" INTEGER,
    "uploadedById" INTEGER NOT NULL,
    "uploadedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "import_files_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "import_batches" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "import_files_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "settings" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "value" JSONB NOT NULL,
    "description" TEXT,
    "updatedById" INTEGER,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "settings_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "userId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link" TEXT,
    "dedupeKey" TEXT NOT NULL,
    "readAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "notifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "notification_templates" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "sendInApp" BOOLEAN NOT NULL DEFAULT true,
    "sendEmail" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" INTEGER,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "notification_templates_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "weekly_reports" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "weekEnding" DATETIME NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "generatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "weekly_report_recipients" (
    "userId" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "addedById" INTEGER NOT NULL,
    "addedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "weekly_report_recipients_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "weekly_report_recipients_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "file_purges" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "beforeDate" DATETIME NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'READY',
    "fileCount" INTEGER NOT NULL,
    "totalBytes" BIGINT NOT NULL,
    "backupNote" TEXT,
    "createdById" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "downloadedAt" DATETIME,
    "downloadedById" INTEGER,
    "deletedAt" DATETIME,
    "deletedById" INTEGER,
    CONSTRAINT "file_purges_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "file_purges_downloadedById_fkey" FOREIGN KEY ("downloadedById") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "file_purges_deletedById_fkey" FOREIGN KEY ("deletedById") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "file_purge_items" (
    "purgeId" INTEGER NOT NULL,
    "storedFileId" INTEGER NOT NULL,

    PRIMARY KEY ("purgeId", "storedFileId"),
    CONSTRAINT "file_purge_items_purgeId_fkey" FOREIGN KEY ("purgeId") REFERENCES "file_purges" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "file_purge_items_storedFileId_fkey" FOREIGN KEY ("storedFileId") REFERENCES "stored_files" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "modules_key_key" ON "modules"("key");

-- CreateIndex
CREATE UNIQUE INDEX "work_items_referenceCode_key" ON "work_items"("referenceCode");

-- CreateIndex
CREATE INDEX "work_items_moduleId_status_idx" ON "work_items"("moduleId", "status");

-- CreateIndex
CREATE INDEX "work_items_assigneeUserId_status_idx" ON "work_items"("assigneeUserId", "status");

-- CreateIndex
CREATE INDEX "work_items_teamKey_status_idx" ON "work_items"("teamKey", "status");

-- CreateIndex
CREATE INDEX "work_items_warehouseId_idx" ON "work_items"("warehouseId");

-- CreateIndex
CREATE INDEX "work_items_clientId_idx" ON "work_items"("clientId");

-- CreateIndex
CREATE INDEX "audit_logs_entityType_entityId_idx" ON "audit_logs"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "audit_logs_occurredAt_idx" ON "audit_logs"("occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "jobs_dedupeKey_key" ON "jobs"("dedupeKey");

-- CreateIndex
CREATE INDEX "jobs_status_runAt_idx" ON "jobs"("status", "runAt");

-- CreateIndex
CREATE UNIQUE INDEX "teams_key_key" ON "teams"("key");

-- CreateIndex
CREATE UNIQUE INDEX "roles_key_key" ON "roles"("key");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_externalId_key" ON "users"("externalId");

-- CreateIndex
CREATE INDEX "users_teamId_idx" ON "users"("teamId");

-- CreateIndex
CREATE INDEX "user_roles_roleId_idx" ON "user_roles"("roleId");

-- CreateIndex
CREATE UNIQUE INDEX "warehouses_code_key" ON "warehouses"("code");

-- CreateIndex
CREATE UNIQUE INDEX "clients_code_key" ON "clients"("code");

-- CreateIndex
CREATE INDEX "clients_mbdOwnerUserId_idx" ON "clients"("mbdOwnerUserId");

-- CreateIndex
CREATE INDEX "client_warehouses_warehouseId_idx" ON "client_warehouses"("warehouseId");

-- CreateIndex
CREATE UNIQUE INDEX "holidays_date_key" ON "holidays"("date");

-- CreateIndex
CREATE INDEX "user_warehouses_warehouseId_idx" ON "user_warehouses"("warehouseId");

-- CreateIndex
CREATE UNIQUE INDEX "reports_key_key" ON "reports"("key");

-- CreateIndex
CREATE INDEX "role_report_grants_reportId_idx" ON "role_report_grants"("reportId");

-- CreateIndex
CREATE UNIQUE INDEX "user_report_grants_userId_reportId_key" ON "user_report_grants"("userId", "reportId");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_tokenHash_key" ON "sessions"("tokenHash");

-- CreateIndex
CREATE INDEX "sessions_userId_idx" ON "sessions"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "password_tokens_tokenHash_key" ON "password_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "password_tokens_userId_purpose_idx" ON "password_tokens"("userId", "purpose");

-- CreateIndex
CREATE UNIQUE INDEX "sops_code_key" ON "sops"("code");

-- CreateIndex
CREATE UNIQUE INDEX "sops_scopeKey_key" ON "sops"("scopeKey");

-- CreateIndex
CREATE UNIQUE INDEX "sops_currentActiveVersionId_key" ON "sops"("currentActiveVersionId");

-- CreateIndex
CREATE INDEX "sops_warehouseId_idx" ON "sops"("warehouseId");

-- CreateIndex
CREATE INDEX "sops_clientId_idx" ON "sops"("clientId");

-- CreateIndex
CREATE INDEX "sops_ownerUserId_idx" ON "sops"("ownerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "sop_versions_code_key" ON "sop_versions"("code");

-- CreateIndex
CREATE UNIQUE INDEX "sop_versions_supersededById_key" ON "sop_versions"("supersededById");

-- CreateIndex
CREATE UNIQUE INDEX "sop_versions_activeKey_key" ON "sop_versions"("activeKey");

-- CreateIndex
CREATE UNIQUE INDEX "sop_versions_openKey_key" ON "sop_versions"("openKey");

-- CreateIndex
CREATE UNIQUE INDEX "sop_versions_sopId_versionNo_key" ON "sop_versions"("sopId", "versionNo");

-- CreateIndex
CREATE UNIQUE INDEX "sop_drafts_code_key" ON "sop_drafts"("code");

-- CreateIndex
CREATE UNIQUE INDEX "sop_drafts_versionId_draftNo_key" ON "sop_drafts"("versionId", "draftNo");

-- CreateIndex
CREATE UNIQUE INDEX "stored_files_storageKey_key" ON "stored_files"("storageKey");

-- CreateIndex
CREATE INDEX "stored_files_sopId_idx" ON "stored_files"("sopId");

-- CreateIndex
CREATE INDEX "stored_files_scanStatus_idx" ON "stored_files"("scanStatus");

-- CreateIndex
CREATE INDEX "stored_files_stageTaskId_idx" ON "stored_files"("stageTaskId");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_definitions_key_key" ON "workflow_definitions"("key");

-- CreateIndex
CREATE UNIQUE INDEX "stage_definitions_definitionId_stageNo_key" ON "stage_definitions"("definitionId", "stageNo");

-- CreateIndex
CREATE UNIQUE INDEX "workflows_versionId_key" ON "workflows"("versionId");

-- CreateIndex
CREATE UNIQUE INDEX "workflows_runningKey_key" ON "workflows"("runningKey");

-- CreateIndex
CREATE UNIQUE INDEX "workflows_workItemId_key" ON "workflows"("workItemId");

-- CreateIndex
CREATE INDEX "workflows_sopId_idx" ON "workflows"("sopId");

-- CreateIndex
CREATE INDEX "workflows_status_idx" ON "workflows"("status");

-- CreateIndex
CREATE INDEX "workflows_startedAt_idx" ON "workflows"("startedAt");

-- CreateIndex
CREATE INDEX "workflows_completedAt_idx" ON "workflows"("completedAt");

-- CreateIndex
CREATE INDEX "stage_tasks_assigneeUserId_status_idx" ON "stage_tasks"("assigneeUserId", "status");

-- CreateIndex
CREATE INDEX "stage_tasks_status_dueAt_idx" ON "stage_tasks"("status", "dueAt");

-- CreateIndex
CREATE INDEX "stage_tasks_status_completedAt_idx" ON "stage_tasks"("status", "completedAt");

-- CreateIndex
CREATE INDEX "stage_tasks_stageNo_completedAt_idx" ON "stage_tasks"("stageNo", "completedAt");

-- CreateIndex
CREATE UNIQUE INDEX "stage_tasks_workflowId_stageNo_draftNo_key" ON "stage_tasks"("workflowId", "stageNo", "draftNo");

-- CreateIndex
CREATE INDEX "stage_intervals_stageTaskId_kind_idx" ON "stage_intervals"("stageTaskId", "kind");

-- CreateIndex
CREATE INDEX "stage_events_workflowId_occurredAt_idx" ON "stage_events"("workflowId", "occurredAt");

-- CreateIndex
CREATE INDEX "reviewer_nominations_reviewerUserId_removedAt_idx" ON "reviewer_nominations"("reviewerUserId", "removedAt");

-- CreateIndex
CREATE UNIQUE INDEX "reviewer_nominations_stageTaskId_reviewerUserId_key" ON "reviewer_nominations"("stageTaskId", "reviewerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "import_batches_workbookKey_key" ON "import_batches"("workbookKey");

-- CreateIndex
CREATE INDEX "import_issues_batchId_rowNumber_idx" ON "import_issues"("batchId", "rowNumber");

-- CreateIndex
CREATE UNIQUE INDEX "import_files_storageKey_key" ON "import_files"("storageKey");

-- CreateIndex
CREATE UNIQUE INDEX "import_files_storedFileId_key" ON "import_files"("storedFileId");

-- CreateIndex
CREATE UNIQUE INDEX "import_files_batchId_nameKey_key" ON "import_files"("batchId", "nameKey");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_dedupeKey_key" ON "notifications"("dedupeKey");

-- CreateIndex
CREATE INDEX "notifications_userId_readAt_idx" ON "notifications"("userId", "readAt");

-- CreateIndex
CREATE INDEX "notifications_userId_createdAt_idx" ON "notifications"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "weekly_reports_weekEnding_key" ON "weekly_reports"("weekEnding");

-- CreateIndex
CREATE UNIQUE INDEX "weekly_reports_storageKey_key" ON "weekly_reports"("storageKey");

-- CreateIndex
CREATE INDEX "weekly_report_recipients_addedById_idx" ON "weekly_report_recipients"("addedById");

-- CreateIndex
CREATE INDEX "file_purges_createdById_idx" ON "file_purges"("createdById");

-- CreateIndex
CREATE INDEX "file_purges_downloadedById_idx" ON "file_purges"("downloadedById");

-- CreateIndex
CREATE INDEX "file_purges_deletedById_idx" ON "file_purges"("deletedById");

-- CreateIndex
CREATE INDEX "file_purge_items_storedFileId_idx" ON "file_purge_items"("storedFileId");


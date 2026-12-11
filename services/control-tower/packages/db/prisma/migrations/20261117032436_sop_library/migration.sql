-- CreateTable
CREATE TABLE `sops` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(30) NOT NULL,
    `scopeKey` VARCHAR(30) NOT NULL,
    `level` ENUM('WAREHOUSE', 'CLIENT') NOT NULL,
    `warehouseId` INTEGER NOT NULL,
    `clientId` INTEGER NULL,
    `title` VARCHAR(200) NOT NULL,
    `ownerUserId` INTEGER NOT NULL,
    `agreementClauseRef` VARCHAR(200) NULL,
    `currentActiveVersionId` INTEGER NULL,
    `createdById` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `sops_code_key`(`code`),
    UNIQUE INDEX `sops_scopeKey_key`(`scopeKey`),
    UNIQUE INDEX `sops_currentActiveVersionId_key`(`currentActiveVersionId`),
    INDEX `sops_warehouseId_idx`(`warehouseId`),
    INDEX `sops_clientId_idx`(`clientId`),
    INDEX `sops_ownerUserId_idx`(`ownerUserId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sop_versions` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `sopId` INTEGER NOT NULL,
    `versionNo` INTEGER NOT NULL,
    `code` VARCHAR(40) NOT NULL,
    `documentStatus` ENUM('DRAFT', 'IN_APPROVAL', 'ACTIVE', 'OBSOLETE') NOT NULL DEFAULT 'DRAFT',
    `reason` ENUM('NEW_SOP', 'CLIENT_REQUEST', 'PROCESS_CHANGE', 'AGREEMENT_CHANGE', 'PERIODIC_REVIEW', 'AUDIT_FINDING', 'OTHER', 'IMPORTED') NOT NULL,
    `reasonNote` VARCHAR(500) NULL,
    `effectiveAt` DATETIME(3) NULL,
    `supersededById` INTEGER NULL,
    `addendumPending` BOOLEAN NOT NULL DEFAULT false,
    `activeKey` INTEGER NULL,
    `openKey` INTEGER NULL,
    `createdById` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `sop_versions_code_key`(`code`),
    UNIQUE INDEX `sop_versions_supersededById_key`(`supersededById`),
    UNIQUE INDEX `sop_versions_activeKey_key`(`activeKey`),
    UNIQUE INDEX `sop_versions_openKey_key`(`openKey`),
    UNIQUE INDEX `sop_versions_sopId_versionNo_key`(`sopId`, `versionNo`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sop_drafts` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `versionId` INTEGER NOT NULL,
    `draftNo` INTEGER NOT NULL,
    `code` VARCHAR(45) NOT NULL,
    `createdById` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `sop_drafts_code_key`(`code`),
    UNIQUE INDEX `sop_drafts_versionId_draftNo_key`(`versionId`, `draftNo`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `stored_files` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `storageKey` VARCHAR(500) NOT NULL,
    `originalName` VARCHAR(255) NOT NULL,
    `mimeType` VARCHAR(100) NOT NULL,
    `sizeBytes` INTEGER NOT NULL,
    `sha256` CHAR(64) NOT NULL,
    `kind` ENUM('SOP_DOCUMENT', 'EVIDENCE', 'ADDENDUM', 'REFERENCE') NOT NULL,
    `scanStatus` ENUM('PENDING', 'CLEAN', 'INFECTED', 'SKIPPED') NOT NULL DEFAULT 'PENDING',
    `scanDetail` VARCHAR(500) NULL,
    `scannedAt` DATETIME(3) NULL,
    `isArchived` BOOLEAN NOT NULL DEFAULT false,
    `sopId` INTEGER NOT NULL,
    `versionId` INTEGER NULL,
    `draftId` INTEGER NULL,
    `uploadedById` INTEGER NOT NULL,
    `uploadedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `stored_files_storageKey_key`(`storageKey`),
    INDEX `stored_files_sopId_idx`(`sopId`),
    INDEX `stored_files_scanStatus_idx`(`scanStatus`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `sops` ADD CONSTRAINT `sops_warehouseId_fkey` FOREIGN KEY (`warehouseId`) REFERENCES `warehouses`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sops` ADD CONSTRAINT `sops_clientId_fkey` FOREIGN KEY (`clientId`) REFERENCES `clients`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sops` ADD CONSTRAINT `sops_ownerUserId_fkey` FOREIGN KEY (`ownerUserId`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sops` ADD CONSTRAINT `sops_currentActiveVersionId_fkey` FOREIGN KEY (`currentActiveVersionId`) REFERENCES `sop_versions`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sops` ADD CONSTRAINT `sops_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sop_versions` ADD CONSTRAINT `sop_versions_sopId_fkey` FOREIGN KEY (`sopId`) REFERENCES `sops`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sop_versions` ADD CONSTRAINT `sop_versions_supersededById_fkey` FOREIGN KEY (`supersededById`) REFERENCES `sop_versions`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sop_versions` ADD CONSTRAINT `sop_versions_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sop_drafts` ADD CONSTRAINT `sop_drafts_versionId_fkey` FOREIGN KEY (`versionId`) REFERENCES `sop_versions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sop_drafts` ADD CONSTRAINT `sop_drafts_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stored_files` ADD CONSTRAINT `stored_files_sopId_fkey` FOREIGN KEY (`sopId`) REFERENCES `sops`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stored_files` ADD CONSTRAINT `stored_files_versionId_fkey` FOREIGN KEY (`versionId`) REFERENCES `sop_versions`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stored_files` ADD CONSTRAINT `stored_files_draftId_fkey` FOREIGN KEY (`draftId`) REFERENCES `sop_drafts`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `stored_files` ADD CONSTRAINT `stored_files_uploadedById_fkey` FOREIGN KEY (`uploadedById`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

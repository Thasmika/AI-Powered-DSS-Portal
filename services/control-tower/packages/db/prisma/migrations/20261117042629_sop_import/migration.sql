-- CreateTable
CREATE TABLE `import_batches` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `status` ENUM('DRY_RUN', 'VALIDATED', 'COMMITTED', 'FAILED') NOT NULL DEFAULT 'DRY_RUN',
    `workbookName` VARCHAR(255) NOT NULL,
    `workbookKey` VARCHAR(500) NOT NULL,
    `workbookSha256` CHAR(64) NOT NULL,
    `failureReason` VARCHAR(1000) NULL,
    `errorReportKey` VARCHAR(500) NULL,
    `dryRunTotals` JSON NULL,
    `checkedAt` DATETIME(3) NULL,
    `filesChangedAt` DATETIME(3) NULL,
    `resultTotals` JSON NULL,
    `committedAt` DATETIME(3) NULL,
    `committedById` INTEGER NULL,
    `signedOffAt` DATETIME(3) NULL,
    `signedOffById` INTEGER NULL,
    `signOffNote` VARCHAR(1000) NULL,
    `createdById` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `import_batches_workbookKey_key`(`workbookKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `import_issues` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `batchId` INTEGER NOT NULL,
    `rowNumber` INTEGER NOT NULL,
    `column` VARCHAR(50) NOT NULL,
    `severity` ENUM('ERROR', 'WARNING') NOT NULL,
    `message` VARCHAR(500) NOT NULL,

    INDEX `import_issues_batchId_rowNumber_idx`(`batchId`, `rowNumber`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `import_files` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `batchId` INTEGER NOT NULL,
    `originalName` VARCHAR(255) NOT NULL,
    `nameKey` VARCHAR(255) NOT NULL,
    `storageKey` VARCHAR(500) NOT NULL,
    `sizeBytes` INTEGER NOT NULL,
    `sha256` CHAR(64) NOT NULL,
    `storedFileId` INTEGER NULL,
    `uploadedById` INTEGER NOT NULL,
    `uploadedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `import_files_storageKey_key`(`storageKey`),
    UNIQUE INDEX `import_files_storedFileId_key`(`storedFileId`),
    UNIQUE INDEX `import_files_batchId_nameKey_key`(`batchId`, `nameKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `import_batches` ADD CONSTRAINT `import_batches_committedById_fkey` FOREIGN KEY (`committedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `import_batches` ADD CONSTRAINT `import_batches_signedOffById_fkey` FOREIGN KEY (`signedOffById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `import_batches` ADD CONSTRAINT `import_batches_createdById_fkey` FOREIGN KEY (`createdById`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `import_issues` ADD CONSTRAINT `import_issues_batchId_fkey` FOREIGN KEY (`batchId`) REFERENCES `import_batches`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `import_files` ADD CONSTRAINT `import_files_batchId_fkey` FOREIGN KEY (`batchId`) REFERENCES `import_batches`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `import_files` ADD CONSTRAINT `import_files_uploadedById_fkey` FOREIGN KEY (`uploadedById`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

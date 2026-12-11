-- CreateTable
CREATE TABLE `weekly_reports` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `weekEnding` DATE NOT NULL,
    `storageKey` VARCHAR(500) NOT NULL,
    `sizeBytes` INTEGER NOT NULL,
    `generatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `weekly_reports_weekEnding_key`(`weekEnding`),
    UNIQUE INDEX `weekly_reports_storageKey_key`(`storageKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

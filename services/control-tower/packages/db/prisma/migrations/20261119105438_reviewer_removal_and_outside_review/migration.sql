-- AlterTable
ALTER TABLE `reviewer_nominations` ADD COLUMN `recordedById` INTEGER NULL,
    ADD COLUMN `removedReason` VARCHAR(500) NULL;

-- AddForeignKey
ALTER TABLE `reviewer_nominations` ADD CONSTRAINT `reviewer_nominations_recordedById_fkey` FOREIGN KEY (`recordedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

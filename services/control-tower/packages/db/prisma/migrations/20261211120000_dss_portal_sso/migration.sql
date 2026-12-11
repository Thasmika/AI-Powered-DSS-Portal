-- Module 3 of the EFL DSS Portal: people signed in through the portal (single sign-on).
ALTER TABLE `users` MODIFY `authProvider` ENUM('LOCAL', 'MICROSOFT', 'DSS_PORTAL') NOT NULL DEFAULT 'LOCAL';

CREATE TABLE `access_requests` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`email` varchar(320) NOT NULL,
	`name` varchar(255) NOT NULL,
	`company` varchar(255),
	`reason` text,
	`status` enum('pending','approved','denied') NOT NULL DEFAULT 'pending',
	`reviewedBy` int,
	`reviewedAt` timestamp,
	`denialReason` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `access_requests_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `accounts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`clayRecordId` varchar(255),
	`clayTableId` varchar(255),
	`name` varchar(255) NOT NULL,
	`domain` varchar(255),
	`domainVariations` json,
	`industry` varchar(100),
	`employeeCount` int,
	`revenue` varchar(100),
	`location` varchar(255),
	`region` varchar(100),
	`intentScore` int DEFAULT 0,
	`relationship` varchar(50) DEFAULT 'Prospect',
	`description` text,
	`website` varchar(500),
	`linkedinUrl` varchar(500),
	`techStack` text,
	`securityStack` text,
	`triggerEvents` text,
	`rawData` json,
	`aiOverviewCache` text,
	`aiInsightsCache` text,
	`aiResearchCache` text,
	`aiCacheUpdatedAt` timestamp,
	`sixsenseId` varchar(255),
	`sixsenseBuyingStage` varchar(100),
	`sixsenseProfileFit` varchar(100),
	`sixsenseSegments` text,
	`lastSixsenseSync` timestamp,
	`sfdcAccountId` varchar(18),
	`phone` varchar(50),
	`type` varchar(100),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `accounts_id` PRIMARY KEY(`id`),
	CONSTRAINT `accounts_org_clayRecordId` UNIQUE(`orgId`,`clayRecordId`)
);
--> statement-breakpoint
CREATE TABLE `aiChatHistory` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`userId` int NOT NULL,
	`sessionId` varchar(64) NOT NULL,
	`role` varchar(20) NOT NULL,
	`content` text NOT NULL,
	`metadata` json,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `aiChatHistory_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `aiContext` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`accountId` int,
	`contactId` int,
	`contextType` varchar(50) NOT NULL,
	`prompt` text,
	`response` text,
	`model` varchar(50),
	`createdBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `aiContext_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `aiInsights` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`accountId` int,
	`insightType` varchar(50) NOT NULL,
	`title` varchar(255),
	`content` text NOT NULL,
	`confidence` int,
	`source` varchar(50),
	`metadata` json,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `aiInsights_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `aiResponseCache` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`queryHash` varchar(64) NOT NULL,
	`query` text NOT NULL,
	`contextHash` varchar(64),
	`answer` text NOT NULL,
	`reasoning` text,
	`model` varchar(50),
	`hitCount` int DEFAULT 1,
	`lastHitAt` timestamp NOT NULL DEFAULT (now()),
	`expiresAt` timestamp NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `aiResponseCache_id` PRIMARY KEY(`id`),
	CONSTRAINT `aiResponseCache_org_query` UNIQUE(`orgId`,`queryHash`)
);
--> statement-breakpoint
CREATE TABLE `auditLogs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`userId` int NOT NULL,
	`eventType` varchar(100) NOT NULL,
	`description` text NOT NULL,
	`ipAddress` varchar(45),
	`userAgent` text,
	`metadata` json,
	`timestamp` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `auditLogs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `calls` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`accountId` int,
	`contactId` int,
	`title` varchar(255),
	`duration` int,
	`recordingUrl` varchar(500),
	`transcriptUrl` varchar(500),
	`gongCallId` varchar(255),
	`sentiment` varchar(50),
	`keyTopics` text,
	`actionItems` text,
	`callDate` timestamp NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `calls_id` PRIMARY KEY(`id`),
	CONSTRAINT `calls_org_gongCallId` UNIQUE(`orgId`,`gongCallId`)
);
--> statement-breakpoint
CREATE TABLE `connector_credentials` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`provider` varchar(64) NOT NULL,
	`secret` text NOT NULL,
	`hint` varchar(32),
	`createdBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`revokedAt` timestamp,
	CONSTRAINT `connector_credentials_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `contacts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`accountId` int,
	`clayRecordId` varchar(255),
	`firstName` varchar(255),
	`lastName` varchar(255),
	`name` varchar(255),
	`title` varchar(255),
	`email` varchar(320),
	`phone` varchar(50),
	`linkedinUrl` varchar(500),
	`location` varchar(255),
	`department` varchar(100),
	`sfdcContactId` varchar(18),
	`mobilePhone` varchar(50),
	`directPhone` varchar(50),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `contacts_id` PRIMARY KEY(`id`),
	CONSTRAINT `contacts_org_clayRecordId` UNIQUE(`orgId`,`clayRecordId`)
);
--> statement-breakpoint
CREATE TABLE `contextStore` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`type` varchar(64) NOT NULL,
	`key` varchar(255) NOT NULL,
	`value` text NOT NULL,
	`metadata` text,
	`userId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `contextStore_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `dataProcessingJobs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`userId` int NOT NULL,
	`jobType` varchar(100) NOT NULL,
	`status` varchar(50) DEFAULT 'pending',
	`inputFileKey` varchar(500),
	`inputFileUrl` varchar(1000),
	`outputFileKey` varchar(500),
	`outputFileUrl` varchar(1000),
	`recordsTotal` int DEFAULT 0,
	`recordsProcessed` int DEFAULT 0,
	`recordsSuccess` int DEFAULT 0,
	`recordsFailed` int DEFAULT 0,
	`errorLog` json,
	`fieldMappings` json,
	`transformRules` json,
	`learnings` json,
	`startedAt` timestamp,
	`completedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `dataProcessingJobs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `documentChunks` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`documentId` int NOT NULL,
	`chunkIndex` int NOT NULL,
	`content` text NOT NULL,
	`embedding` json,
	`metadata` json,
	`tokenCount` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `documentChunks_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `documents` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`accountId` int,
	`contactId` int,
	`callId` int,
	`fileName` varchar(255) NOT NULL,
	`fileKey` varchar(500) NOT NULL,
	`fileUrl` varchar(500) NOT NULL,
	`fileType` varchar(100),
	`fileSize` int,
	`uploadedBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `documents_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `dust_cache` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`query_hash` varchar(64) NOT NULL,
	`query` text NOT NULL,
	`result` text NOT NULL,
	`account_id` int,
	`contact_id` int,
	`created_at` timestamp DEFAULT (now()),
	`expires_at` timestamp,
	CONSTRAINT `dust_cache_id` PRIMARY KEY(`id`),
	CONSTRAINT `dust_cache_org_query` UNIQUE(`orgId`,`query_hash`)
);
--> statement-breakpoint
CREATE TABLE `emailHistory` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`userId` int NOT NULL,
	`accountId` int,
	`contactId` int,
	`recipientEmail` varchar(320),
	`subject` varchar(500),
	`body` text,
	`attachments` json,
	`status` varchar(50) DEFAULT 'generated',
	`sentAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `emailHistory_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `emailSequences` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`name` varchar(255) NOT NULL,
	`description` text,
	`steps` json NOT NULL,
	`isActive` boolean DEFAULT true,
	`createdBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `emailSequences_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `email_verification_codes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`code` varchar(6) NOT NULL,
	`email` varchar(320) NOT NULL,
	`expiresAt` timestamp NOT NULL,
	`attempts` int DEFAULT 0,
	`verified` boolean DEFAULT false,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `email_verification_codes_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `enrichmentLogs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`entityType` varchar(50) NOT NULL,
	`entityId` int NOT NULL,
	`source` varchar(50) NOT NULL,
	`status` varchar(50) NOT NULL,
	`dataSnapshot` text,
	`errorMessage` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `enrichmentLogs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `followUps` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`userId` int NOT NULL,
	`accountId` int,
	`contactId` int,
	`title` varchar(500) NOT NULL,
	`notes` text,
	`dueDate` timestamp NOT NULL,
	`status` varchar(32) NOT NULL DEFAULT 'open',
	`completedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `followUps_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `generatedContent` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`userId` int NOT NULL,
	`contentType` varchar(100) NOT NULL,
	`title` varchar(500),
	`content` text NOT NULL,
	`ragSourceIds` json,
	`accountId` int,
	`contactId` int,
	`promptUsed` text,
	`userEdits` text,
	`feedback` varchar(50),
	`outcome` varchar(100),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `generatedContent_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `intentScores` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`accountId` int NOT NULL,
	`score` int NOT NULL,
	`category` varchar(100),
	`keywords` text,
	`source` varchar(50),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `intentScores_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `knowledgeBase` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`userId` int NOT NULL,
	`fileName` varchar(500) NOT NULL,
	`fileKey` varchar(500) NOT NULL,
	`fileUrl` varchar(1000) NOT NULL,
	`mimeType` varchar(100),
	`fileSize` int,
	`category` varchar(100),
	`status` varchar(50) DEFAULT 'processing',
	`chunkCount` int DEFAULT 0,
	`metadata` json,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `knowledgeBase_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `newsItems` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`accountId` int,
	`title` varchar(500) NOT NULL,
	`url` varchar(500),
	`source` varchar(255),
	`publishedAt` timestamp,
	`summary` text,
	`sentiment` varchar(50),
	`relevanceScore` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `newsItems_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `opportunities` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`accountId` int NOT NULL,
	`name` varchar(255) NOT NULL,
	`amount` decimal(15,2),
	`stage` varchar(50) NOT NULL DEFAULT 'Discovery',
	`probability` int DEFAULT 10,
	`status` varchar(20) NOT NULL DEFAULT 'Open',
	`expectedCloseDate` timestamp,
	`sfdcOpportunityId` varchar(18),
	`aiSuccessScore` int,
	`aiInsights` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `opportunities_id` PRIMARY KEY(`id`),
	CONSTRAINT `opportunities_org_sfdcOpportunityId` UNIQUE(`orgId`,`sfdcOpportunityId`)
);
--> statement-breakpoint
CREATE TABLE `organization_invites` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`email` varchar(320) NOT NULL,
	`role` enum('user','admin') NOT NULL DEFAULT 'user',
	`tokenHash` varchar(64) NOT NULL,
	`invitedBy` int,
	`expiresAt` timestamp NOT NULL,
	`acceptedAt` timestamp,
	`revokedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `organization_invites_id` PRIMARY KEY(`id`),
	CONSTRAINT `organization_invites_tokenHash_unique` UNIQUE(`tokenHash`)
);
--> statement-breakpoint
CREATE TABLE `organizations` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(255) NOT NULL,
	`slug` varchar(100) NOT NULL,
	`profile` json,
	`entitlements` json,
	`stripe_customer_id` varchar(255),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `organizations_id` PRIMARY KEY(`id`),
	CONSTRAINT `organizations_slug_unique` UNIQUE(`slug`)
);
--> statement-breakpoint
CREATE TABLE `outreachCampaigns` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`name` varchar(255) NOT NULL,
	`sequenceId` int,
	`accountIds` json,
	`contactIds` json,
	`status` varchar(50) NOT NULL,
	`startDate` timestamp,
	`endDate` timestamp,
	`stats` json,
	`createdBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `outreachCampaigns_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `password_reset_codes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`code` varchar(32) NOT NULL,
	`email` varchar(320) NOT NULL,
	`expiresAt` timestamp NOT NULL,
	`used` boolean DEFAULT false,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `password_reset_codes_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `rfps` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`accountId` int,
	`title` varchar(500) NOT NULL,
	`description` text,
	`agency` varchar(255),
	`solicitationNumber` varchar(255),
	`postedDate` timestamp,
	`responseDeadline` timestamp,
	`awardAmount` varchar(100),
	`samGovId` varchar(255),
	`url` varchar(500),
	`status` varchar(50),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `rfps_id` PRIMARY KEY(`id`),
	CONSTRAINT `rfps_org_solicitationNumber` UNIQUE(`orgId`,`solicitationNumber`),
	CONSTRAINT `rfps_org_samGovId` UNIQUE(`orgId`,`samGovId`)
);
--> statement-breakpoint
CREATE TABLE `sixsense6QA` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`accountName` varchar(255) NOT NULL,
	`sixsenseId` varchar(64),
	`crmAccountId` varchar(64),
	`dateCreated` timestamp,
	`responseTimeDays` int DEFAULT 0,
	`lastActiveDaysAgo` int DEFAULT 0,
	`salesActivities` int DEFAULT 0,
	`reachedContacts` int DEFAULT 0,
	`owner` varchar(255),
	`domain` varchar(255),
	`country` varchar(100),
	`isWorked` boolean DEFAULT false,
	`dataAsOf` timestamp NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `sixsense6QA_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `sixsense6QAPerformance` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`day` timestamp NOT NULL,
	`total6QAs` int DEFAULT 0,
	`new6QAs` int DEFAULT 0,
	`worked` int DEFAULT 0,
	`unworked` int DEFAULT 0,
	`avgSalesActivities` decimal(5,1),
	`avgContactsReached` decimal(5,1),
	`avgDaysToFirstActivity` decimal(5,1),
	`avgDaysSinceLastActivity` decimal(5,1),
	`dataAsOf` timestamp NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `sixsense6QAPerformance_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `sixsenseBuyingStageMetrics` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`timeframe` varchar(100) NOT NULL,
	`buyingStage` varchar(50) NOT NULL,
	`numberOfAccounts` int DEFAULT 0,
	`newPipelineUSD` decimal(15,2),
	`totalWonUSD` decimal(15,2),
	`dataAsOf` timestamp NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `sixsenseBuyingStageMetrics_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `sixsenseEngagementMetrics` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`timeWindow` varchar(100) NOT NULL,
	`engagementState` varchar(100) NOT NULL,
	`accounts` int DEFAULT 0,
	`amountUSD` decimal(15,2),
	`dataAsOf` timestamp NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `sixsenseEngagementMetrics_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `sixsenseKeywords` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`keyword` varchar(255) NOT NULL,
	`totalAccounts` int DEFAULT 0,
	`accountsWithWebVisits` int DEFAULT 0,
	`accountsWith6QA` int DEFAULT 0,
	`accountsWithOpportunities` int DEFAULT 0,
	`accountsWithRelevantOpportunities` int DEFAULT 0,
	`category` varchar(100),
	`dataAsOf` timestamp NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `sixsenseKeywords_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `transcriptReports` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`userId` int NOT NULL DEFAULT 0,
	`name` varchar(255) NOT NULL,
	`transcript` text NOT NULL,
	`analysis` json NOT NULL,
	`accountId` int,
	`contactId` int,
	`shareId` varchar(64) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `transcriptReports_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `usage_events` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`kind` varchar(32) NOT NULL,
	`quantity` int NOT NULL DEFAULT 1,
	`detail` varchar(255),
	`at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `usage_events_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `userInteractions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`userId` int,
	`sessionId` varchar(64),
	`actionType` varchar(100) NOT NULL,
	`inputData` json,
	`outputData` json,
	`feedback` varchar(50),
	`feedbackDetails` text,
	`contextUsed` json,
	`accountId` int,
	`contactId` int,
	`durationMs` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `userInteractions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`openId` varchar(64) NOT NULL,
	`name` text,
	`email` varchar(320),
	`passwordHash` varchar(255),
	`loginMethod` varchar(64),
	`isApproved` boolean DEFAULT false,
	`role` enum('user','admin') NOT NULL DEFAULT 'user',
	`twoFactorEnabled` boolean DEFAULT false,
	`twoFactorSecret` varchar(255),
	`twoFactorBackupCodes` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`lastSignedIn` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `users_id` PRIMARY KEY(`id`),
	CONSTRAINT `users_openId_unique` UNIQUE(`openId`),
	CONSTRAINT `users_email_unique` UNIQUE(`email`)
);
--> statement-breakpoint
CREATE TABLE `validationCache` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`entityType` varchar(50) NOT NULL,
	`entityId` int NOT NULL,
	`field` varchar(100) NOT NULL,
	`isValid` boolean NOT NULL,
	`severity` varchar(20),
	`issue` text,
	`suggestion` text,
	`evidence` text,
	`confidence` decimal(3,2),
	`checkedAt` timestamp NOT NULL DEFAULT (now()),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `validationCache_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `webhook_credentials` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orgId` int NOT NULL DEFAULT 1,
	`provider` varchar(64) NOT NULL,
	`secretHash` varchar(64) NOT NULL,
	`label` varchar(255),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`revokedAt` timestamp,
	CONSTRAINT `webhook_credentials_id` PRIMARY KEY(`id`),
	CONSTRAINT `webhook_credentials_secretHash_unique` UNIQUE(`secretHash`)
);
--> statement-breakpoint
CREATE INDEX `accounts_org_domain` ON `accounts` (`orgId`,`domain`);--> statement-breakpoint
CREATE INDEX `connector_credentials_org_provider` ON `connector_credentials` (`orgId`,`provider`);--> statement-breakpoint
CREATE INDEX `contacts_org_email` ON `contacts` (`orgId`,`email`);--> statement-breakpoint
CREATE INDEX `dust_cache_account_id` ON `dust_cache` (`account_id`);--> statement-breakpoint
CREATE INDEX `dust_cache_contact_id` ON `dust_cache` (`contact_id`);--> statement-breakpoint
CREATE INDEX `dust_cache_expires_at` ON `dust_cache` (`expires_at`);--> statement-breakpoint
CREATE INDEX `followUps_user_status_due_idx` ON `followUps` (`userId`,`status`,`dueDate`);--> statement-breakpoint
CREATE INDEX `usage_events_org_kind_at` ON `usage_events` (`orgId`,`kind`,`at`);
CREATE DATABASE IF NOT EXISTS guidance_db;
USE guidance_db;

CREATE TABLE IF NOT EXISTS `Counselor` (
  `id` VARCHAR(255) PRIMARY KEY,
  `name` VARCHAR(255) NOT NULL,
  `avatar` VARCHAR(255)
);

CREATE TABLE IF NOT EXISTS `User` (
  `id` VARCHAR(255) PRIMARY KEY,
  `fullName` VARCHAR(255) NOT NULL,
  `email` VARCHAR(255) NOT NULL UNIQUE,
  `phone` VARCHAR(255),
  `studentId` VARCHAR(255) NOT NULL UNIQUE,
  `academicProgram` VARCHAR(255),
  `yearLevel` VARCHAR(255),
  `avatar` VARCHAR(255),
  `password` VARCHAR(255) NOT NULL DEFAULT 'password',
  `counselorId` VARCHAR(255),
  FOREIGN KEY (`counselorId`) REFERENCES `Counselor`(`id`) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS `Preference` (
  `id` VARCHAR(255) PRIMARY KEY,
  `appointmentReminders` BOOLEAN DEFAULT TRUE,
  `emailNotifications` BOOLEAN DEFAULT FALSE,
  `calendarSync` BOOLEAN DEFAULT TRUE,
  `userId` VARCHAR(255) NOT NULL UNIQUE,
  FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS `Appointment` (
  `id` VARCHAR(255) PRIMARY KEY,
  `tag` VARCHAR(255) NOT NULL,
  `detail` VARCHAR(255) NOT NULL,
  `datetime` DATETIME NOT NULL,
  `status` ENUM('pending','serving','completed','cancelled') NOT NULL DEFAULT 'pending',
  `userId` VARCHAR(255),
  `counselorId` VARCHAR(255) NOT NULL,
  FOREIGN KEY (`counselorId`) REFERENCES `Counselor`(`id`) ON DELETE CASCADE,
  FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS `Queue` (
  `id` VARCHAR(255) PRIMARY KEY,
  `estimatedWait` VARCHAR(255) NOT NULL,
  `peopleAhead` INT DEFAULT 0,
  `status` VARCHAR(255) DEFAULT 'active',
  `joinedQueue` BOOLEAN DEFAULT FALSE,
  `counselorId` VARCHAR(255) NOT NULL,
  FOREIGN KEY (`counselorId`) REFERENCES `Counselor`(`id`) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS `WalkInEntry` (
  `id` VARCHAR(255) PRIMARY KEY,
  `userId` VARCHAR(255),
  `queueNumber` INT NOT NULL,
  `status` ENUM('waiting','serving','done','withdrawn') NOT NULL DEFAULT 'waiting',
  `joinedAt` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE SET NULL
);

-- NO INITIAL MOCK DATA

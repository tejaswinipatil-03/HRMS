-- AlterTable
ALTER TABLE `leave_policies`
    ADD COLUMN `allow_year_end_reset` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `allow_carry_forward` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `allow_encashment` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `max_carry_forward_days` DOUBLE NULL,
    ADD COLUMN `max_encashment_days` DOUBLE NULL;

-- AlterTable
ALTER TABLE `leave_balances`
    ADD COLUMN `company_id` VARCHAR(64) NOT NULL DEFAULT 'DEFAULT',
    ADD COLUMN `newly_allocated_days` DOUBLE NULL,
    ADD COLUMN `carried_forward_days` DOUBLE NOT NULL DEFAULT 0;

CREATE INDEX `leave_balances_company_id_year_idx` ON `leave_balances`(`company_id`, `year`);

-- CreateTable
CREATE TABLE `leave_year_configs` (
    `id` VARCHAR(191) NOT NULL,
    `company_id` VARCHAR(64) NOT NULL,
    `company_name` VARCHAR(128) NOT NULL DEFAULT 'Default Organization',
    `financial_year_type` ENUM('APRIL_MARCH', 'JANUARY_DECEMBER', 'CUSTOM') NOT NULL DEFAULT 'JANUARY_DECEMBER',
    `custom_start_date` DATE NULL,
    `custom_end_date` DATE NULL,
    `active_period_start` DATE NOT NULL,
    `active_period_end` DATE NOT NULL,
    `active_leave_year` INTEGER NOT NULL,
    `timezone` VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
    `settlement_policy` ENUM('RESET_LAPSE', 'CARRY_FORWARD', 'ENCASHMENT') NOT NULL DEFAULT 'RESET_LAPSE',
    `encashment_formula_type` ENUM('FIXED_DAILY_RATE', 'SALARY_DIVISOR') NULL,
    `encashment_daily_rate` DOUBLE NULL,
    `encashment_monthly_salary` DOUBLE NULL,
    `encashment_salary_divisor` DOUBLE NULL,
    `encashment_multiplier` DOUBLE NULL DEFAULT 1,
    `encashment_currency` VARCHAR(12) NOT NULL DEFAULT 'INR',
    `updated_by_user_id` VARCHAR(64) NULL,
    `updated_by_name` VARCHAR(128) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `leave_year_configs_company_id_key`(`company_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `employee_encashment_rates` (
    `id` VARCHAR(191) NOT NULL,
    `company_id` VARCHAR(64) NOT NULL DEFAULT 'DEFAULT',
    `employee_id` VARCHAR(64) NOT NULL,
    `monthly_salary` DOUBLE NULL,
    `daily_rate_override` DOUBLE NULL,
    `currency` VARCHAR(12) NOT NULL DEFAULT 'INR',
    `updated_by_user_id` VARCHAR(64) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `employee_encashment_rates_company_id_idx`(`company_id`),
    UNIQUE INDEX `employee_encashment_rates_company_id_employee_id_key`(`company_id`, `employee_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `leave_year_config_audits` (
    `id` VARCHAR(191) NOT NULL,
    `company_id` VARCHAR(64) NOT NULL,
    `action` VARCHAR(64) NOT NULL,
    `previous_value` JSON NULL,
    `new_value` JSON NOT NULL,
    `changed_by_user_id` VARCHAR(64) NULL,
    `changed_by_name` VARCHAR(128) NULL,
    `reason` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `leave_year_config_audits_company_id_created_at_idx`(`company_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `leave_year_end_runs` (
    `id` VARCHAR(191) NOT NULL,
    `company_id` VARCHAR(64) NOT NULL,
    `leave_year_key` VARCHAR(64) NOT NULL,
    `leave_year_label` VARCHAR(64) NOT NULL,
    `period_start_date` DATE NOT NULL,
    `period_end_date` DATE NOT NULL,
    `next_leave_year` INTEGER NOT NULL,
    `policy_applied` ENUM('RESET_LAPSE', 'CARRY_FORWARD', 'ENCASHMENT') NOT NULL,
    `status` ENUM('IN_PROGRESS', 'COMPLETED', 'PARTIAL', 'FAILED') NOT NULL DEFAULT 'IN_PROGRESS',
    `triggered_by` VARCHAR(32) NOT NULL,
    `triggered_by_user_id` VARCHAR(64) NULL,
    `triggered_by_name` VARCHAR(128) NULL,
    `total_employees` INTEGER NOT NULL DEFAULT 0,
    `processed_entries` INTEGER NOT NULL DEFAULT 0,
    `skipped_entries` INTEGER NOT NULL DEFAULT 0,
    `failed_entries` INTEGER NOT NULL DEFAULT 0,
    `total_lapsed_days` DOUBLE NOT NULL DEFAULT 0,
    `total_carried_forward_days` DOUBLE NOT NULL DEFAULT 0,
    `total_encashed_days` DOUBLE NOT NULL DEFAULT 0,
    `total_encashment_amount` DOUBLE NOT NULL DEFAULT 0,
    `error_summary` TEXT NULL,
    `started_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `leave_year_end_runs_company_id_status_idx`(`company_id`, `status`),
    UNIQUE INDEX `leave_year_end_runs_company_id_leave_year_key_key`(`company_id`, `leave_year_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `leave_year_end_transactions` (
    `id` VARCHAR(191) NOT NULL,
    `run_id` VARCHAR(191) NOT NULL,
    `company_id` VARCHAR(64) NOT NULL,
    `leave_year_key` VARCHAR(64) NOT NULL,
    `leave_year` INTEGER NOT NULL,
    `next_leave_year` INTEGER NOT NULL,
    `employee_id` VARCHAR(64) NOT NULL,
    `employee_name` VARCHAR(128) NULL,
    `leave_type` ENUM('CASUAL', 'SICK', 'EARNED', 'COMP_OFF', 'UNPAID') NOT NULL,
    `policy_applied` ENUM('RESET_LAPSE', 'CARRY_FORWARD', 'ENCASHMENT') NOT NULL,
    `transaction_type` ENUM('LAPSED', 'CARRIED_FORWARD', 'ENCASHED', 'SKIPPED_INELIGIBLE', 'FAILED') NOT NULL,
    `opening_allocated_days` DOUBLE NOT NULL DEFAULT 0,
    `used_days` DOUBLE NOT NULL DEFAULT 0,
    `pending_days` DOUBLE NOT NULL DEFAULT 0,
    `remaining_days` DOUBLE NOT NULL DEFAULT 0,
    `eligible_days` DOUBLE NOT NULL DEFAULT 0,
    `newly_allocated_days` DOUBLE NOT NULL DEFAULT 0,
    `carried_forward_days` DOUBLE NOT NULL DEFAULT 0,
    `lapsed_days` DOUBLE NOT NULL DEFAULT 0,
    `encashed_days` DOUBLE NOT NULL DEFAULT 0,
    `daily_rate_used` DOUBLE NULL,
    `encashment_amount` DOUBLE NOT NULL DEFAULT 0,
    `currency` VARCHAR(12) NULL,
    `payment_status` ENUM('PENDING', 'APPROVED', 'PAID', 'CANCELLED') NULL,
    `payment_reference` VARCHAR(128) NULL,
    `paid_at` DATETIME(3) NULL,
    `calculation_details` JSON NULL,
    `notes` VARCHAR(500) NULL,
    `processed_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `leave_year_end_transactions_company_id_leave_year_key_idx`(`company_id`, `leave_year_key`),
    INDEX `leave_year_end_transactions_employee_id_idx`(`employee_id`),
    INDEX `leave_year_end_transactions_transaction_type_idx`(`transaction_type`),
    UNIQUE INDEX `leave_year_end_transactions_company_id_leave_year_key_employe_key`(`company_id`, `leave_year_key`, `employee_id`, `leave_type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `leave_year_end_transactions` ADD CONSTRAINT `leave_year_end_transactions_run_id_fkey` FOREIGN KEY (`run_id`) REFERENCES `leave_year_end_runs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- One-time local database setup for the MySQL / MariaDB showcase build (m8), run as the server's root user:
--   mysql -u root -p -e "SET @app_password = '...'; SOURCE scripts/db-roles.sql;"
--
-- The PostgreSQL build had two roles (a table owner for migrations and an app role under row-level security).
-- MySQL has no row-level security, so there is one user for everything; on Hostinger the database and its
-- user are created in hPanel instead, and this file isn't used.
CREATE DATABASE IF NOT EXISTS mrloriku CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
SET @create = CONCAT('CREATE USER IF NOT EXISTS ''mrloriku''@''localhost'' IDENTIFIED BY ', QUOTE(@app_password));
PREPARE s FROM @create; EXECUTE s; DEALLOCATE PREPARE s;
GRANT ALL PRIVILEGES ON mrloriku.* TO 'mrloriku'@'localhost';

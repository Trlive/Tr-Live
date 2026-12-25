-- Engellenen kişi o anda gizli miydi? (2.191.0) Gizliyken engellenen kişinin gerçek adı "Engellenenler" listesinde görünmez.
-- Geri alma: tools/sql/geri_al_167_block_was_hidden.sql
ALTER TABLE user_blocks ADD COLUMN IF NOT EXISTS was_hidden BOOLEAN NOT NULL DEFAULT FALSE;

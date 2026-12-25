-- Lock of the history: the database refuses to change or delete a line, whoever asks.
-- To run once, as the MySQL administrator (root), after the new backend has started a first
-- time (it links the older lines, which writes on them). Safe to run again.
--
--   docker exec -i <mysql container> sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" <database>' < scripts/journal-verrou.sql
--
-- Not covered: somebody with every access to the server can remove these triggers, or empty the
-- whole table. The copies kept outside the server would show it.

DROP TRIGGER IF EXISTS journal_actions_modification;
CREATE TRIGGER journal_actions_modification BEFORE UPDATE ON journal_actions
  FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'The history cannot be changed';

DROP TRIGGER IF EXISTS journal_actions_suppression;
CREATE TRIGGER journal_actions_suppression BEFORE DELETE ON journal_actions
  FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'The history cannot be deleted';

DROP TRIGGER IF EXISTS security_logs_modification;
CREATE TRIGGER security_logs_modification BEFORE UPDATE ON security_logs
  FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'The history cannot be changed';

DROP TRIGGER IF EXISTS security_logs_suppression;
CREATE TRIGGER security_logs_suppression BEFORE DELETE ON security_logs
  FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'The history cannot be deleted';

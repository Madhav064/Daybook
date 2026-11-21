-- One row per item. `seq` increases on every accepted change, so a device can
-- ask for "everything after seq N" to catch up.
CREATE TABLE items (
  id   TEXT PRIMARY KEY,
  hlc  TEXT NOT NULL,
  data TEXT NOT NULL,
  seq  INTEGER NOT NULL
);
CREATE INDEX items_seq ON items (seq);

"""Undo / redo, stored in MongoDB.

Every change to the `ideas` collection records one history entry holding a
snapshot of the affected docs BEFORE and AFTER the change:

    add theme    before=[]               after=[theme, 5 children]
    edit card    before=[old card]       after=[new card]
    delete card  before=[subtree, ...]   after=[...]
    delete all   before=[every card]     after=[]

Undo swaps "after" back to "before"; redo swaps "before" to "after".
Because it's just snapshots, two small functions handle every kind of change.

Entries are a stack ordered by `seq`. Undone entries stay (with undone=True)
so they can be redone, until a brand-new change clears them, which is how
undo/redo works in any editor.
"""

MAX_ENTRIES = 50


class History:
    def __init__(self, ideas, entries):
        self.ideas = ideas      # the collection we're undoing changes to
        self.entries = entries  # where history entries are stored

    def record(self, label, before, after):
        """Save one change. `label` is shown in the menu, e.g. 'add "Rage"'."""
        self.entries.delete_many({"undone": True})  # new change -> redo stack is gone
        last = self.entries.find_one(sort=[("seq", -1)])
        self.entries.insert_one({
            "seq": last["seq"] + 1 if last else 1,
            "label": label,
            "before": before,
            "after": after,
            "undone": False,
        })
        # Keep only the newest MAX_ENTRIES.
        old = [e["_id"] for e in self.entries.find({}, {"_id": 1}).sort("seq", -1).skip(MAX_ENTRIES)]
        if old:
            self.entries.delete_many({"_id": {"$in": old}})

    def undo(self):
        """Undo the newest change. Returns its label, or None if nothing to undo."""
        entry = self.entries.find_one({"undone": False}, sort=[("seq", -1)])
        if not entry:
            return None
        self._swap(remove=entry["after"], insert=entry["before"])
        self.entries.update_one({"_id": entry["_id"]}, {"$set": {"undone": True}})
        return entry["label"]

    def redo(self):
        """Redo the oldest undone change. Returns its label, or None."""
        entry = self.entries.find_one({"undone": True}, sort=[("seq", 1)])
        if not entry:
            return None
        self._swap(remove=entry["before"], insert=entry["after"])
        self.entries.update_one({"_id": entry["_id"]}, {"$set": {"undone": False}})
        return entry["label"]

    def status(self):
        """Labels for the menu: what Undo and Redo would do right now."""
        u = self.entries.find_one({"undone": False}, sort=[("seq", -1)], projection={"label": 1})
        r = self.entries.find_one({"undone": True}, sort=[("seq", 1)], projection={"label": 1})
        return {"undo": u["label"] if u else None, "redo": r["label"] if r else None}

    def _swap(self, remove, insert):
        """Replace one snapshot with the other. Deleting every id in both lists
        first means edited docs get replaced instead of duplicated."""
        ids = [d["_id"] for d in remove] + [d["_id"] for d in insert]
        self.ideas.delete_many({"_id": {"$in": ids}})
        if insert:
            self.ideas.insert_many(insert)

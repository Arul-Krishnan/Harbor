package harbor.notes;

/** SpotBugs bait: the trim always runs on null. */
public class UnsafeNote {
    public String title() {
        String value = null;
        return value.trim();
    }
}

package harbor.notes;

/** Sample controller. SpotBugs can see the null return if this file is compiled. */
public class NoteController {
    public String first(String[] notes) {
        if (notes.length == 0) {
            return null;
        }
        return notes[0].trim();
    }
}

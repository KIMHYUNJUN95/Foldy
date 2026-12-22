package com.harutokyo.foldy;

import static org.junit.Assert.assertEquals;

import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

public class NativeReplyUpdateTest {
    @Test public void combinesImeChangesButKeepsNextTurn() {
        List<Runnable> queue = new ArrayList<>();
        StringBuilder text = new StringBuilder();
        List<String> seen = new ArrayList<>();
        NativeReplyPlugin.Update update = new NativeReplyPlugin.Update(() -> seen.add(text.toString()));
        update.schedule(queue::add);
        text.append("가");
        update.schedule(queue::add);
        update.schedule(queue::add);
        assertEquals(1, queue.size());
        queue.remove(0).run();
        assertEquals("가", seen.get(0));
        text.append("나");
        update.schedule(queue::add);
        queue.remove(0).run();
        assertEquals("가나", seen.get(1));
    }

    @Test public void rejectedPostCanRetryAndCloseCancelsWork() {
        List<Runnable> queue = new ArrayList<>();
        NativeReplyPlugin.Update update = new NativeReplyPlugin.Update(() -> { throw new AssertionError(); });
        update.schedule(task -> false);
        update.schedule(queue::add);
        assertEquals(1, queue.size());
        update.cancel(queue::remove);
        assertEquals(0, queue.size());
        update.run();
    }
}

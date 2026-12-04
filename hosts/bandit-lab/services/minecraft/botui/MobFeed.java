package botui;

import com.sun.net.httpserver.HttpExchange;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.bukkit.Bukkit;
import org.bukkit.Chunk;
import org.bukkit.World;
import org.bukkit.entity.Enemy;
import org.bukkit.entity.Entity;
import org.bukkit.entity.LivingEntity;
import org.bukkit.entity.Player;
import org.bukkit.plugin.Plugin;
import org.bukkit.scheduler.BukkitTask;

/**
 * Samples the mobs of all entity-ticking chunks for the hub's danger map, sliced over ticks so one tick never spends more than
 * {@link #BUDGET_NANOS}. Threads: the sampler runs on the main thread only; the HTTP handler reads the volatile {@link Snap}.
 */
final class MobFeed {
    static final int SAMPLE_TICKS = 20, MOB_MAX = 2000;
    static final long BUDGET_NANOS = 500_000;

    /** Immutable once published: {@code mobs} is an unmodifiable list of records, {@code chunks} is never written again. */
    private record Snap(List<MobSample.Mob> mobs, int[] chunks, int dropped, long at) {}

    private final Plugin plugin;
    private final World world;
    private volatile Snap snap; // null until the first pass finished
    // Written by the main thread only, read by the stats handler.
    private volatile int passTicks;
    private volatile double maxTickMs;
    // Main thread only.
    private BukkitTask task;
    private Chunk[] pass; // null = no pass running
    private MobSample sample;
    private int next, ticks, lastStart = -SAMPLE_TICKS;
    private long worstNanos, passAt; // passAt: nanoTime when the running pass started (its mobs are at least that old)

    MobFeed(Plugin plugin, World world) {
        this.plugin = plugin;
        this.world = world;
    }

    void start() {
        task = Bukkit.getScheduler().runTaskTimer(plugin, this::tick, 1, 1);
    }

    /** Main thread (onDisable). */
    void stop() {
        if (task != null) task.cancel();
    }

    // ---- main thread ------------------------------------------------------------------------

    private void tick() {
        long t0 = System.nanoTime();
        int now = Bukkit.getCurrentTick();
        if (pass == null) {
            if (now - lastStart < SAMPLE_TICKS) return;
            lastStart = now;
            pass = world.getLoadedChunks();
            passAt = t0;
            sample = new MobSample();
            next = 0;
            ticks = 0;
            worstNanos = 0;
        }
        ticks++;
        while (next < pass.length && System.nanoTime() - t0 < BUDGET_NANOS) scan(pass[next++]);
        boolean done = next >= pass.length;
        if (done) finish();
        worstNanos = Math.max(worstNanos, System.nanoTime() - t0);
        if (done) maxTickMs = worstNanos / 1e6;
    }

    /** Only entity-ticking chunks count as covered: the border ring and chunks the world feed loads for a moment are skipped. */
    private void scan(Chunk c) {
        if (!c.isLoaded() || c.getLoadLevel() != Chunk.LoadLevel.ENTITY_TICKING || !c.isEntitiesLoaded()) return;
        for (Entity e : c.getEntities()) {
            if (e instanceof LivingEntity && !(e instanceof Player)) {
                sample.add(e.getEntityId(), e.getType().getKey().getKey(), e instanceof Enemy, e.getX(), e.getY(), e.getZ());
            }
        }
        sample.chunk(c.getX(), c.getZ()); // only after the entities were read: a throw above leaves the chunk uncovered
    }

    private void finish() {
        try {
            List<Player> players = world.getPlayers();
            double[] xz = new double[players.size() * 2];
            for (int i = 0; i < players.size(); i++) {
                xz[2 * i] = players.get(i).getX();
                xz[2 * i + 1] = players.get(i).getZ();
            }
            List<MobSample.Mob> mobs = sample.capped(xz, MOB_MAX);
            snap = new Snap(mobs, sample.chunks(), sample.size() - mobs.size(), passAt);
            passTicks = ticks;
        } finally { // a throw must not leave the finished pass behind: it would be finished (and throw) again every tick
            pass = null;
            sample = null;
        }
    }

    // ---- HTTP (BotUi's pool) ----------------------------------------------------------------

    void handle(HttpExchange x) throws Exception {
        Snap s = snap;
        Map<String, Object> o = new LinkedHashMap<>();
        o.put("age_ms", s == null ? null : (System.nanoTime() - s.at) / 1_000_000);
        List<Object> rows = new ArrayList<>();
        if (s != null) for (MobSample.Mob m : s.mobs) rows.add(Arrays.asList(m.id(), m.type(), m.cls(), m.danger() ? 1 : 0, m.x(), m.y(), m.z()));
        o.put("mobs", rows);
        o.put("chunks", s == null ? List.of() : Arrays.stream(s.chunks).boxed().toList());
        o.put("dropped", s == null ? 0 : s.dropped);
        BotUi.reply(x, 200, o);
    }

    /** For /world/stats. */
    void stats(Map<String, Object> o) {
        Snap s = snap;
        o.put("mobs", s == null ? 0 : s.mobs.size());
        o.put("mobChunks", s == null ? 0 : s.chunks.length / 2);
        o.put("mobPassTicks", passTicks);
        o.put("mobMaxTickMs", maxTickMs);
    }
}

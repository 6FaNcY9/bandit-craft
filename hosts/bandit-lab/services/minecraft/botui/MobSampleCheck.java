package botui;

import java.util.List;

/** Derivation check for MobClass and MobSample (run with -ea). Not part of the jar. */
final class MobSampleCheck {
    private MobSampleCheck() {}

    public static void main(String[] args) {
        boolean ea = false;
        assert ea = true;
        if (!ea) throw new AssertionError("run with -ea");

        assert "hostile".equals(MobClass.of("zombie", true)) && "hostile".equals(MobClass.of("slime", true)) && "hostile".equals(MobClass.of("phantom", true));
        assert "neutral".equals(MobClass.of("enderman", true)) && MobClass.danger("enderman") && MobClass.danger("spider") && MobClass.danger("cave_spider");
        assert "neutral".equals(MobClass.of("iron_golem", false)) && !MobClass.danger("wolf") && !MobClass.danger("zombie");
        assert "passive".equals(MobClass.of("cow", false)) && "passive".equals(MobClass.of("villager", false)) && "passive".equals(MobClass.of("some_new_animal", false));
        assert MobClass.of("player", false) == null && MobClass.of("armor_stand", false) == null;

        MobSample s = new MobSample();
        s.add(1, "cow", false, 0.04, 64, 0);          // near the player
        s.add(2, "zombie", true, 100, 64.26, 100);    // far
        s.add(3, "zombie", true, 5, 64, 5);           // near
        s.add(4, "enderman", true, 50, 64, 50);
        s.add(5, "armor_stand", false, 0, 64, 0);     // not sampled
        s.add(3, "zombie", true, 6, 64, 6);           // seen again in a later slice: replaces
        assert s.size() == 4;
        List<MobSample.Mob> c = s.capped(new double[] {0, 0}, 3);
        assert c.stream().map(MobSample.Mob::id).toList().equals(List.of(3, 2, 4)) : c;   // hostiles nearest first, then danger; the cow is cut
        assert c.get(0).x() == 6.0 && c.get(1).y() == 64.3 && c.get(2).danger();
        s.chunk(-3, 7); s.chunk(0, 0);
        assert java.util.Arrays.equals(s.chunks(), new int[] {-3, 7, 0, 0});
    }
}

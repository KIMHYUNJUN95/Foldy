package com.harutokyo.foldy;

import static org.junit.Assert.*;

import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.HashSet;
import java.util.Set;
import javax.xml.parsers.DocumentBuilderFactory;
import org.junit.Test;
import org.w3c.dom.Element;

public class NativeContractTest {
    private static String read(String path) throws Exception {
        return new String(Files.readAllBytes(Paths.get(path)), java.nio.charset.StandardCharsets.UTF_8);
    }

    @Test public void shortcutsStayInTheirOwnPackage() throws Exception {
        for (String variant : new String[]{"main", "debug"}) {
            String target = "com.harutokyo.foldy" + (variant.equals("debug") ? ".debug" : "");
            var intents = DocumentBuilderFactory.newInstance().newDocumentBuilder()
                .parse("src/" + variant + "/res/xml/shortcuts.xml").getElementsByTagName("intent");
            Set<String> links = new HashSet<>();
            for (int i = 0; i < intents.getLength(); i++) {
                Element intent = (Element) intents.item(i);
                assertEquals(target, intent.getAttribute("android:targetPackage"));
                assertEquals("com.harutokyo.foldy.MainActivity", intent.getAttribute("android:targetClass"));
                links.add(intent.getAttribute("android:data"));
            }
            assertEquals(Set.of("com.harutokyo.foldy://open/new-task", "com.harutokyo.foldy://open/attendance",
                "com.harutokyo.foldy://open/my-rooms"), links);
        }
    }

    @Test public void debugFallbackCannotOpenProduction() throws Exception {
        String folder = "build/generated/foldy/debugAssets/";
        for (String path : new String[]{"capacitor.config.json", "public/index.html"}) {
            String data = read(folder + path);
            assertTrue(data.contains("http://127.0.0.1:3000"));
            assertFalse(data.contains("stay-ops-two.vercel.app"));
        }
    }

    @Test public void optionalHardwareDoesNotExcludeTablets() throws Exception {
        var nodes = DocumentBuilderFactory.newInstance().newDocumentBuilder()
            .parse("src/main/AndroidManifest.xml").getElementsByTagName("uses-feature");
        Set<String> features = new HashSet<>();
        for (int i = 0; i < nodes.getLength(); i++) {
            Element node = (Element) nodes.item(i);
            if ("false".equals(node.getAttribute("android:required"))) features.add(node.getAttribute("android:name"));
        }
        for (String feature : new String[]{"camera", "location", "location.gps", "microphone", "screen.portrait"}) {
            assertTrue(feature, features.contains("android.hardware." + feature));
        }
    }
}

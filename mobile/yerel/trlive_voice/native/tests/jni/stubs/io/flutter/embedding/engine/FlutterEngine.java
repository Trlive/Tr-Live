package io.flutter.embedding.engine;

import io.flutter.embedding.engine.plugins.FlutterPlugin;
import io.flutter.embedding.engine.plugins.PluginRegistry;
import java.util.HashMap;
import java.util.Map;

/** Taklit: yalnız eklenti listesi (gerçek motorda GeneratedPluginRegistrant doldurur). */
public class FlutterEngine {
  public final Map<Class<?>, FlutterPlugin> plugins = new HashMap<>();

  public PluginRegistry getPlugins() {
    return plugins::get;
  }
}

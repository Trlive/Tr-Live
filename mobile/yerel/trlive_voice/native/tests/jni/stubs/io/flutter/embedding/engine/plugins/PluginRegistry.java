package io.flutter.embedding.engine.plugins;

public interface PluginRegistry {
  FlutterPlugin get(Class<? extends FlutterPlugin> pluginClass);
}

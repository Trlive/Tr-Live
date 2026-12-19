// Uygulamadaki gibi: paketli görseller şifreli, kökte çözen paket var (lib/main.dart, services/secure_assets.dart).
import 'package:flutter/widgets.dart';
import 'package:tr_live/services/secure_assets.dart';

Widget secureAssetsBuilder(BuildContext context, Widget? child) =>
    DefaultAssetBundle(bundle: SecureAssetBundle.instance, child: child ?? const SizedBox.shrink());

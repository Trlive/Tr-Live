import 'package:flutter/foundation.dart';

/// Son takip / takibi bırakma. Açık listeler (akış) aynı kişinin bütün kayıtlarını bununla günceller;
/// yoksa bir gönderiden ya da profilden takip edilen kişinin öbür gönderilerinde "Takip et" kalır.
final followChange = ValueNotifier<({String userId, bool following})?>(null);

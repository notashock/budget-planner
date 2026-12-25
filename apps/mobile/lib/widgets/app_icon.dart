import 'package:flutter/widgets.dart';
import 'package:flutter_svg/flutter_svg.dart';

/// The installed app's own icon, on every start screen (web: AppIcon.jsx).
class AppIcon extends StatelessWidget {
  const AppIcon({super.key, this.size = 80});
  final double size;

  @override
  Widget build(BuildContext context) =>
      ExcludeSemantics(child: SvgPicture.asset('assets/app_icon.svg', width: size, height: size));
}

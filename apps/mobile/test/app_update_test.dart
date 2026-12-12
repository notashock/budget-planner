import 'package:budget_mobile/services/app_update_service.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> rel(String tag, int? build, {bool pre = true, bool apk = true, bool sum = true, bool draft = false}) => {
      'tag_name': tag,
      'prerelease': pre,
      'draft': draft,
      'body': build == null ? 'Hand-made build' : '- Version: `x` (build $build)',
      'assets': [
        if (apk) {'name': 'budget-planner-x.apk', 'browser_download_url': 'https://e/$tag.apk', 'size': 21000000},
        if (sum) {'name': 'budget-planner-x.apk.sha256', 'browser_download_url': 'https://e/$tag.sha256'},
      ],
    };

void main() {
  test('picks the highest build above the installed one', () {
    final r = pickUpdate([rel('v1.1.2-pre.8', 50), rel('v1.1.2-pre.9', 52), rel('v1.1.2-pre.7', 48)],
        currentBuild: 50, includeTests: true);
    expect(r?.tag, 'v1.1.2-pre.9');
    expect(r?.version, '1.1.2-pre.9');
    expect(r?.build, 52);
    expect(r?.apkUrl, 'https://e/v1.1.2-pre.9.apk');
    expect(r?.apkBytes, 21000000);
  });

  test('null when nothing is newer', () {
    expect(pickUpdate([rel('v1.1.2-pre.9', 52)], currentBuild: 52, includeTests: true), isNull);
  });

  test('test builds only when asked for', () {
    final list = [rel('v1.2.0-pre.1', 60), rel('v1.1.2', 55, pre: false)];
    expect(pickUpdate(list, currentBuild: 50, includeTests: false)?.tag, 'v1.1.2');
    expect(pickUpdate(list, currentBuild: 50, includeTests: true)?.tag, 'v1.2.0-pre.1');
  });

  test('skips drafts, missing assets and notes without a build number', () {
    final list = [
      rel('v9', 99, draft: true),
      rel('v8', 98, apk: false),
      rel('v7', 97, sum: false),
      rel('v6', null),
    ];
    expect(pickUpdate(list, currentBuild: 1, includeTests: true), isNull);
  });
}

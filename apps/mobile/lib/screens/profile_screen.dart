import 'package:flutter/material.dart';

import '../engine/currency.dart';
import '../models/person_fund.dart';
import '../models/social.dart';
import '../services/api_service.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import '../widgets/acct_inset.dart';
import '../widgets/confirm_dialog.dart';
import '../widgets/form_rows.dart';
import '../widgets/haptics.dart';
import '../widgets/screen_header.dart';
import '../widgets/springs.dart';

/// The user's profile, who they follow and who follows them (ADR 0094). Following
/// someone shows only the money between the two of you, from the Held & Lent
/// records they switched on for you.
class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key});

  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  final _api = ApiService();
  final _name = TextEditingController();
  final _handle = TextEditingController();
  final _follow = TextEditingController();
  Social? _data;
  List<PersonFund> _funds = const [];
  bool _editing = false;
  String? _openId;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    for (final c in [_name, _handle, _follow]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final page = _api.getProfile();
      final (social, people) = await (page, _api.getPersonFunds()).wait;
      if (!mounted) return;
      setState(() {
        _data = social;
        _funds = PersonFunds.fromJson(people).funds;
      });
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not load your profile.');
    }
  }

  /// Every change answers with the whole page. True when it went through.
  Future<bool> _run(Future<Social> Function() action) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final social = await action();
      if (!mounted) return false;
      setState(() => _data = social);
      Haptics.confirm();
      return true;
    } catch (e) {
      if (!mounted) return false;
      Haptics.reject();
      setState(() => _error = e is ApiException ? e.message : 'Could not save. Please try again.');
      return false;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _edit(Profile profile) {
    _name.text = profile.name;
    _handle.text = profile.handle;
    setState(() {
      _error = null;
      _editing = true;
    });
  }

  void _stopEditing() {
    if (!mounted) return;
    setState(() {
      _error = null;
      _editing = false;
    });
  }

  Future<void> _deleteProfile() async {
    final sure = await confirmDestructive(
      context,
      title: 'Delete your profile?',
      message: 'You stop following everyone, and everyone stops following you.',
    );
    if (!sure || !await _run(_api.deleteProfile)) return;
    _name.clear();
    _handle.clear();
    _stopEditing();
  }

  Future<void> _sendFollow() async {
    FocusScope.of(context).unfocus();
    if (await _run(() => _api.follow(_follow.text))) _follow.clear();
  }

  Future<void> _accept(Follower f) async {
    if (await _run(() => _api.acceptFollow(f.id)) && mounted) setState(() => _openId = f.id);
  }

  Future<void> _end(String id) => _run(() => _api.endFollow(id));

  // Starting again needs a new request, so an accepted one asks first
  Future<void> _endAccepted(String id, {required String title, required String label}) async {
    final sure = await confirmDestructive(context,
        title: title, message: 'A new request is needed to follow again.', confirmLabel: label);
    if (sure) await _end(id);
  }

  void _toggle(String id) => setState(() => _openId = _openId == id ? null : id);

  @override
  Widget build(BuildContext context) {
    final data = _data;
    final problem = _error == null
        ? null
        : Padding(
            padding: const EdgeInsets.fromLTRB(4, 0, 4, 16),
            child: Semantics(
              liveRegion: true,
              child: Text(_error!, style: AppTypography.inter(fontSize: 13, color: context.palette.badInk)),
            ),
          );
    return PopScope(
      // Back leaves the edit form first
      canPop: !_editing,
      onPopInvokedWithResult: (didPop, _) => didPop ? null : _stopEditing(),
      child: SubPage(
        title: 'Profile',
        child: ListView(
          padding: EdgeInsets.fromLTRB(16, 8, 16, 24 + MediaQuery.paddingOf(context).bottom),
          children: data == null
              ? [
                  if (problem == null)
                    const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
                  else ...[problem, FilledButton(onPressed: _load, child: const Text('Try again'))],
                ]
              : data.profile == null || _editing
                  ? _form(data.profile, problem)
                  : _page(data, data.profile!, problem),
        ),
      ),
    );
  }

  List<Widget> _form(Profile? profile, Widget? problem) => [
        FormGroup(children: [
          FormRow(
            label: 'Name',
            child: RowInput(key: const ValueKey('profile-name'), controller: _name, hint: 'Required', maxLength: 50, words: true),
          ),
          FormRow(
            label: 'Username',
            child: RowInput(
              key: const ValueKey('profile-handle'),
              controller: _handle,
              hint: '@username',
              maxLength: 21,
              // No capitals or word suggestions
              keyboardType: TextInputType.visiblePassword,
            ),
          ),
        ]),
        const SizedBox(height: 16),
        ?problem,
        FilledButton(
          key: const ValueKey('profile-save'),
          onPressed: _busy
              ? null
              : () async {
                  if (await _run(() => _api.saveProfile(_name.text, _handle.text))) _stopEditing();
                },
          child: Text(profile == null ? 'Create profile' : 'Save changes'),
        ),
        if (profile != null)
          TextButton(
            key: const ValueKey('profile-delete'),
            style: TextButton.styleFrom(foregroundColor: context.palette.badInk),
            onPressed: _busy ? null : _deleteProfile,
            child: const Text('Delete profile'),
          ),
      ];

  List<Widget> _page(Social data, Profile me, Widget? problem) {
    final requests = data.requests;
    final followers = [for (final f in data.followers) if (!f.pending) f];
    return [
      AcctInset(children: [
        _PersonRow(person: me, trailing: AcctButton('Edit', key: const ValueKey('profile-edit'), onPressed: () => _edit(me))),
      ]),
      const SizedBox(height: 16),
      AcctInset(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(14, 4, 6, 4),
          child: Row(children: [
            Expanded(
              child: TextField(
                key: const ValueKey('follow-handle'),
                controller: _follow,
                keyboardType: TextInputType.visiblePassword,
                autofillHints: const <String>[],
                textInputAction: TextInputAction.send,
                onSubmitted: _busy ? null : (_) => _sendFollow(),
                style: AppTypography.inter(fontSize: 16, color: context.palette.text),
                decoration: InputDecoration.collapsed(
                  hintText: '@username',
                  hintStyle: AppTypography.inter(fontSize: 16, color: context.palette.textMuted),
                ).copyWith(
                  constraints: const BoxConstraints(minHeight: 44),
                  contentPadding: const EdgeInsets.symmetric(vertical: 12),
                  filled: false,
                  focusedBorder: InputBorder.none,
                  enabledBorder: InputBorder.none,
                ),
              ),
            ),
            const SizedBox(width: 8),
            AcctButton('Follow', key: const ValueKey('follow-send'), primary: true, onPressed: _whenFree(_sendFollow)),
          ]),
        ),
      ]),
      const SizedBox(height: 20),
      ?problem,
      if (requests.isNotEmpty)
        AcctSection(
          title: 'Requests',
          child: AcctInset(children: [
            for (final f in requests)
              _PersonRow(
                key: ValueKey('request-${f.id}'),
                person: f.person,
                below: Wrap(spacing: 8, children: [
                  AcctButton('Accept', key: ValueKey('accept-${f.id}'), primary: true, onPressed: _whenFree(() => _accept(f))),
                  AcctButton('Decline', key: ValueKey('decline-${f.id}'), onPressed: _whenFree(() => _end(f.id))),
                ]),
              ),
          ]),
        ),
      if (data.following.isNotEmpty)
        AcctSection(
          title: 'Following',
          child: AcctInset(children: [
            for (final f in data.following)
              _PersonRow(
                key: ValueKey('following-${f.id}'),
                person: f.person,
                note: f.pending ? 'Requested' : null,
                trailing: f.money == null ? null : _Owed(owedToYou: f.money!.owedToYou, owedByYou: f.money!.owedByYou),
                open: _openId == f.id,
                onTap: () => _toggle(f.id),
                body: Align(
                  alignment: Alignment.centerLeft,
                  child: AcctButton(
                    f.pending ? 'Cancel request' : 'Unfollow',
                    onPressed: _whenFree(() => f.pending
                        ? _end(f.id)
                        : _endAccepted(f.id, title: 'Unfollow ${f.person.name}?', label: 'Unfollow')),
                  ),
                ),
              ),
          ]),
        ),
      if (followers.isNotEmpty)
        AcctSection(
          title: 'Followers',
          child: AcctInset(children: [
            for (final f in followers)
              _PersonRow(
                key: ValueKey('follower-${f.id}'),
                person: f.person,
                open: _openId == f.id,
                onTap: () => _toggle(f.id),
                body: _followerBody(data, f),
              ),
          ]),
        ),
    ];
  }

  // The buttons take no "disabled": while a change is saving, a tap does nothing.
  VoidCallback _whenFree(Future<void> Function() action) => () {
        if (!_busy) action();
      };

  Widget _followerBody(Social data, Follower f) {
    // One marked for someone else already is theirs, so it isn't offered here
    final taken = {for (final o in data.followers) ...o.personFundIds};
    final records = [
      for (final fund in _funds)
        if (f.personFundIds.contains(fund.id) || (fund.status == FundStatus.open && !taken.contains(fund.id))) fund,
    ];
    final p = context.palette;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (records.isNotEmpty) AcctLabel('Shown to ${f.person.name}'),
      for (final fund in records)
        MergeSemantics(
          child: Row(children: [
            Expanded(
              child: Text(
                '${fund.personName}, ${fund.direction == FundDirection.held ? 'you owe' : 'owes you'} '
                '${formatCurrency(fund.outstanding < 0 ? 0 : fund.outstanding, digits: MoneyDigits.auto)}',
                style: AppTypography.inter(fontSize: 14, color: p.text),
              ),
            ),
            const SizedBox(width: 12),
            Switch(
              key: ValueKey('record-${fund.id}'),
              value: f.personFundIds.contains(fund.id),
              onChanged: _busy
                  ? null
                  : (on) => _run(() => _api.setFollowRecords(f.id, [
                        for (final id in f.personFundIds) if (id != fund.id) id,
                        if (on) fund.id,
                      ])),
            ),
          ]),
        ),
      if (records.isNotEmpty) const SizedBox(height: 8),
      Wrap(spacing: 8, children: [
        if (!data.following.any((o) => o.person.handle == f.person.handle))
          AcctButton('Follow back', primary: true, onPressed: _whenFree(() => _run(() => _api.follow(f.person.handle)))),
        AcctButton('Remove',
            onPressed: _whenFree(() => _endAccepted(f.id, title: 'Remove ${f.person.name}?', label: 'Remove'))),
      ]),
    ]);
  }
}

/// What the person recorded as being between you: up to two amounts, or "Settled".
class _Owed extends StatelessWidget {
  const _Owed({required this.owedToYou, required this.owedByYou});
  final int owedToYou;
  final int owedByYou;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final small = AppTypography.inter(fontSize: 12, color: p.textMuted);
    Widget line(String label, int amount) => Text.rich(
          TextSpan(text: '$label ', children: [
            TextSpan(
              text: formatCurrency(amount, digits: MoneyDigits.auto),
              style: AppTypography.inter(fontSize: 14, fontWeight: FontWeight.w600, color: p.text),
            ),
          ]),
          textAlign: TextAlign.end,
          style: small,
        );
    return Column(crossAxisAlignment: CrossAxisAlignment.end, mainAxisSize: MainAxisSize.min, children: [
      if (owedToYou > 0) line('Owes you', owedToYou),
      if (owedByYou > 0) line('You owe', owedByYou),
      if (owedToYou <= 0 && owedByYou <= 0) Text('Settled', style: small),
    ]);
  }
}

/// A person: initial, name over @username. With [body] the row opens in place.
class _PersonRow extends StatelessWidget {
  const _PersonRow({super.key, required this.person, this.note, this.trailing, this.below, this.open = false, this.onTap, this.body});

  final Profile person;
  final String? note;
  final Widget? trailing;

  /// Always under the row.
  final Widget? below;
  final bool open;
  final VoidCallback? onTap;
  final Widget? body;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          child: Row(children: [
            ExcludeSemantics(
              child: CircleAvatar(
                radius: 18,
                backgroundColor: p.accent.withValues(alpha: 0.14),
                child: Text(person.name.characters.first.toUpperCase(),
                    textScaler: TextScaler.noScaling,
                    style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w700, color: p.accent)),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(person.name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w500, color: p.text)),
                const SizedBox(height: 2),
                Text([?note, '@${person.handle}'].join(' · '),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppTypography.inter(fontSize: 12, height: 1.5, color: p.textMuted)),
              ]),
            ),
            if (trailing != null) ...[const SizedBox(width: 12), Flexible(flex: 0, child: trailing!)],
            if (body != null) ...[
              const SizedBox(width: 12),
              SpringBuilder(
                value: open ? 0.25 : 0,
                spring: AppSprings.spatialFast,
                builder: (context, turns, child) => RotationTransition(turns: AlwaysStoppedAnimation(turns), child: child),
                child: Text('›', semanticsLabel: '', style: TextStyle(fontSize: 18, height: 1, color: p.textMuted)),
              ),
            ],
          ]),
        ),
      ),
      if (below != null) Padding(padding: const EdgeInsets.fromLTRB(62, 0, 14, 10), child: below),
      if (body != null)
        FoldOpen(reveal: true, child: open ? Padding(padding: const EdgeInsets.fromLTRB(14, 0, 14, 12), child: body) : null),
    ]);
  }
}

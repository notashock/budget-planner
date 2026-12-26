import 'json_read.dart';

/// GET /api/v1/profile (ADR 0094): the user's profile, who they follow and who follows them.
class Social {
  final Profile? profile;
  final List<Following> following;
  final List<Follower> followers;

  const Social({this.profile, this.following = const [], this.followers = const []});

  factory Social.fromJson(Object? source) {
    final r = JsonReader('Social', source);
    return Social(
      profile: r.json['profile'] == null ? null : Profile.fromJson(r.json['profile']),
      following: r.list('following', Following.fromJson),
      followers: r.list('followers', Follower.fromJson),
    );
  }

  /// People asking to follow the user.
  List<Follower> get requests => [for (final f in followers) if (f.pending) f];
}

class Profile {
  final String name;

  /// The unique username, without the @.
  final String handle;

  const Profile({required this.name, required this.handle});

  factory Profile.fromJson(Object? source) {
    final r = JsonReader('Profile', source);
    return Profile(name: r.string('name'), handle: r.string('handle'));
  }
}

/// Someone the user follows, or asked to.
class Following {
  final String id;
  final Profile person;
  final bool pending;

  /// What that person recorded as being between the two of you, minor units.
  /// Null until they switched a record on for the user.
  final ({int owedToYou, int owedByYou})? money;

  const Following({required this.id, required this.person, required this.pending, this.money});

  factory Following.fromJson(Object? source) {
    final r = JsonReader('Following', source);
    final money = r.json['money'] == null ? null : JsonReader('Following.money', r.json['money']);
    return Following(
      id: r.string('id'),
      person: Profile.fromJson(r.json),
      pending: r.string('status') != 'accepted',
      money: money == null ? null : (owedToYou: money.optMoney('owedToYou') ?? 0, owedByYou: money.optMoney('owedByYou') ?? 0),
    );
  }
}

/// Someone who follows the user, or asks to.
class Follower {
  final String id;
  final Profile person;
  final bool pending;

  /// The user's Held & Lent records shown to them.
  final List<String> personFundIds;

  const Follower({required this.id, required this.person, required this.pending, this.personFundIds = const []});

  factory Follower.fromJson(Object? source) {
    final r = JsonReader('Follower', source);
    return Follower(
      id: r.string('id'),
      person: Profile.fromJson(r.json),
      pending: r.string('status') != 'accepted',
      personFundIds: r.list('personFundIds', (id) => id.toString()),
    );
  }
}

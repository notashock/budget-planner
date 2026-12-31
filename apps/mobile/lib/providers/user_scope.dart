import '../services/capture_service.dart';
import '../services/category_learner.dart';
import '../services/entry_memory.dart';
import 'auth_provider.dart';
import 'budget_provider.dart';

/// Keeps what the app shows inside one user's scope on a shared phone.
///
/// The budget data lives in one [BudgetProvider] for the whole app run, so on
/// its own it outlives a sign-out: the next user saw the last one's month,
/// cards and accounts. Whenever the signed-in user goes away or changes, this
/// clears the loaded data and the remembered entry defaults.
///
/// Returns a function that stops listening.
void Function() bindUserScope(AuthProvider auth, BudgetProvider budget) {
  String? userOf() {
    if (!auth.isAuthenticated) return null;
    final user = auth.user;
    return user == null ? null : user['id']?.toString();
  }

  var current = userOf();

  void onAuthChanged() {
    final next = userOf();
    if (next == current) return;
    final previous = current;
    current = next;
    // Signed in from signed out: nothing of anyone's is loaded yet.
    if (previous == null) return;
    budget.clearForSignOut();
    EntryMemory.clear();
    CategoryLearner.clear();
    // The phone's SMS capture belongs to that user (C-29). A sign-out has turned it
    // off already; a login that only ended keeps it for when they sign in again.
    if (next == null) {
      CaptureService.instance.loginEnded();
    } else {
      CaptureService.instance.wipe();
    }
  }

  auth.addListener(onAuthChanged);
  return () => auth.removeListener(onAuthChanged);
}

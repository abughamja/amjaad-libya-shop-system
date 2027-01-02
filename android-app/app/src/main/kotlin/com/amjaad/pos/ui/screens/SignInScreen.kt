package com.amjaad.pos.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.amjaad.pos.R
import com.amjaad.pos.ui.MainUiState
import com.amjaad.pos.ui.components.*
import com.amjaad.pos.ui.theme.Shop

/** The orange top of the pages before signing in, with the shop's emblem. */
@Composable
fun WelcomeTop(title: String, note: String, content: @Composable ColumnScope.() -> Unit = {}) {
    HeroCard(shape = RoundedCornerShape(bottomStart = 40.dp, bottomEnd = 40.dp), wheel = 180.dp) {
        Column(
            modifier = Modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = 24.dp, vertical = 30.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Surface(shape = RoundedCornerShape(30.dp), color = Color.White, modifier = Modifier.size(96.dp)) {
                Image(painterResource(R.drawable.ic_amjaad_emblem), contentDescription = null, modifier = Modifier.padding(10.dp))
            }
            Spacer(Modifier.height(12.dp))
            Text(title, style = MaterialTheme.typography.headlineMedium, textAlign = TextAlign.Center)
            Text(note, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center)
            content()
        }
    }
}

/** The username and password of the person's own account on the shop's computer. */
@Composable
fun SignInScreen(
    state: MainUiState,
    onSignIn: (username: String, password: String) -> Unit,
    onChangeShop: () -> Unit,
    onDismissError: () -> Unit,
) {
    var username by rememberSaveable { mutableStateOf(state.savedUsername) }
    var password by remember { mutableStateOf("") }
    var show by remember { mutableStateOf(false) }
    var askChange by remember { mutableStateOf(false) }
    val submit = { if (!state.isSigningIn) onSignIn(username, password) }

    Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).imePadding()) {
        WelcomeTop("أمجاد للمبيعات", "ادخل بنفس حسابك في كمبيوتر المحل")
        Column(
            modifier = Modifier.navigationBarsPadding().padding(horizontal = 18.dp, vertical = 24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            state.errorMessage?.let { ErrorBanner(it, onDismissError) }
            ShopField(
                value = username,
                onValueChange = { username = it },
                label = "اسم المستخدم",
                leading = { Icon(Icons.Outlined.Person, contentDescription = null, tint = Shop.tones.accent) },
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Next),
                modifier = Modifier.semantics { contentType = ContentType.Username },
            )
            ShopField(
                value = password,
                onValueChange = { password = it },
                label = "كلمة المرور",
                leading = { Icon(Icons.Outlined.Lock, contentDescription = null, tint = Shop.tones.accent) },
                trailing = {
                    IconButton(onClick = { show = !show }) {
                        Icon(
                            if (show) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                            contentDescription = if (show) "إخفاء كلمة المرور" else "إظهار كلمة المرور",
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                },
                visualTransformation = if (show) VisualTransformation.None else PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Go),
                keyboardActions = KeyboardActions(onGo = { submit() }),
                modifier = Modifier.semantics { contentType = ContentType.Password },
            )
            Spacer(Modifier.height(2.dp))
            BigButton(text = "دخول", onClick = submit, loading = state.isSigningIn)
            Spacer(Modifier.height(20.dp))
            ListRow(onClick = null) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(state.shopName, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text("الهاتف مرتبط بهذا المحل", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                TextButton(onClick = { askChange = true }, shape = CircleShape) {
                    Text("تغيير", style = MaterialTheme.typography.titleSmall, color = Shop.tones.accent)
                }
            }
        }
    }

    if (askChange) {
        AskDialog(
            title = "ربط الهاتف من جديد",
            confirm = "نعم، امسح رمزاً آخر",
            dismiss = "لا",
            onConfirm = {
                askChange = false
                onChangeShop()
            },
            onDismiss = { askChange = false },
        ) {
            Text("ينسى الهاتف هذا المحل، ثم تمسح رمز QR من كمبيوتر المحل مرة أخرى.", style = MaterialTheme.typography.bodyLarge)
        }
    }
}

/** Once for every phone: where the shop's computer is. */
@Composable
fun LinkShopScreen(
    state: MainUiState,
    onQr: (String) -> Unit,
    onAddress: (String) -> Unit,
    onDismissError: () -> Unit,
) {
    var typing by rememberSaveable { mutableStateOf(false) }
    var address by rememberSaveable { mutableStateOf("") }
    Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).imePadding()) {
        WelcomeTop("اربط الهاتف بالمحل", "مرة واحدة فقط لكل هاتف")
        Column(
            modifier = Modifier.navigationBarsPadding().padding(horizontal = 18.dp, vertical = 24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            state.errorMessage?.let { ErrorBanner(it, onDismissError) }
            SectionCard {
                Text(
                    "١. افتح البرنامج في كمبيوتر المحل\n٢. افتح «الإعدادات» ثم «إعدادات الشركة»\n٣. وجّه الكاميرا على رمز QR",
                    style = MaterialTheme.typography.bodyLarge,
                )
                if (state.isSigningIn) LoadingRow()
                else CameraBarcodeScanner(hintText = "رمز QR من كمبيوتر المحل", onCodeScanned = onQr)
            }
            if (typing) {
                SectionCard {
                    ShopField(
                        value = address,
                        onValueChange = { address = it },
                        label = "عنوان كمبيوتر المحل",
                        placeholder = "192.168.1.50",
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
                        keyboardActions = KeyboardActions(onGo = { onAddress(address) }),
                    )
                    BigButton(text = "اربط", onClick = { onAddress(address) }, enabled = address.isNotBlank(), loading = state.isSigningIn)
                }
            } else {
                BigOutlineButton(text = "اكتب العنوان بدل المسح", onClick = { typing = true })
            }
        }
    }
}
